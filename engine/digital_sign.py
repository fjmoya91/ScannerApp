"""Firma digital con certificado (lo que en Acrobat es «Firmar con certificado").

Two operations, both dispatched from document.run:

* ``digital-sign``: signs ``source`` with a certificate and writes the result to
  ``output``. The signature goes in an *incremental update* (pyHanko), so the
  bytes of the original document stay untouched and earlier signatures remain
  valid. PAdES (ETSI.CAdES.detached), SHA-256, certificate chain embedded,
  optional RFC 3161 timestamp and optional DocMDP lock.
* ``cert-info``: reads a certificate and reports who it belongs to.

The certificate comes from a .pfx/.p12 file (password in the environment
variable SCANNERAPP_CERT_PASSWORD, so it never lands in a spec file on disk) or
from the Windows certificate store, where the private key never leaves Windows:
the raw signature is computed by PowerShell/.NET, which also lets smart cards
and their PIN dialogs work.
"""

import asyncio
import base64
import datetime as dt
import io
import json
import os
import subprocess
import tempfile

import fitz  # PyMuPDF

from document import _emit, _progress

PASSWORD_ENV = "SCANNERAPP_CERT_PASSWORD"
# Solo para pruebas: si está definida, el script de PowerShell carga el
# certificado de este .pfx en lugar de buscarlo en el almacén de Windows.
# La aplicación no la define nunca.
TEST_STORE_PFX_ENV = "SCANNERAPP_TEST_STORE_PFX"
TSA_URLS = ("http://timestamp.digicert.com", "http://timestamp.sectigo.com")
FONT_FILES = (r"C:\Windows\Fonts\arial.ttf", r"C:\Windows\Fonts\segoeui.ttf")


# ===================================================================== errores
class CertError(Exception):
    """Error with a message that can be shown to the user as is."""


def _fmt_date(value):
    return value.astimezone().strftime("%d/%m/%Y")


# ============================================================ certificado: info
def _name_attr(name, oid):
    try:
        values = name.get_attributes_for_oid(oid)
    except Exception:
        values = []
    return values[0].value if values else None


def _describe(cert):
    """Datos de un certificado (cryptography.x509.Certificate) para la UI."""
    from cryptography import x509
    from cryptography.x509.oid import NameOID

    cn = _name_attr(cert.subject, NameOID.COMMON_NAME) or cert.subject.rfc4514_string()
    issuer = _name_attr(cert.issuer, NameOID.COMMON_NAME) or cert.issuer.rfc4514_string()
    email = _name_attr(cert.subject, NameOID.EMAIL_ADDRESS)
    if not email:
        try:
            san = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName)
            emails = san.value.get_values_for_type(x509.RFC822Name)
            email = emails[0] if emails else None
        except Exception:
            email = None
    not_before = cert.not_valid_before_utc
    not_after = cert.not_valid_after_utc
    now = dt.datetime.now(dt.timezone.utc)
    info = {
        "name": cn,
        "issuer": issuer,
        "notBefore": not_before.isoformat(),
        "notAfter": not_after.isoformat(),
        "expired": now > not_after,
        "notYetValid": now < not_before,
        "serial": format(cert.serial_number, "X"),
    }
    if email:
        info["email"] = email
    info["dn"] = _distinguished_name(cert.subject)
    return info


# Nombres cortos de los atributos que cryptography deja como OID numérico.
_DN_NAMES = {
    "2.5.4.5": "serialNumber", "2.5.4.4": "sn", "2.5.4.42": "givenName",
    "2.5.4.97": "organizationIdentifier", "2.5.4.12": "title",
    "2.5.4.13": "description", "1.2.840.113549.1.9.1": "email",
}


def _distinguished_name(name):
    """El «nombre distintivo» como lo escribe Acrobat: cn=…, o=…, c=ES."""
    parts = []
    for attr in reversed(list(name)):
        key = _DN_NAMES.get(attr.oid.dotted_string)
        if key is None:
            key = attr.rfc4514_string().split("=", 1)[0]
            if key[:1].isdigit():
                continue
            key = key.lower()
        parts.append(f"{key}={attr.value}")
    return ", ".join(parts)


def _check_validity(info):
    if info["expired"]:
        raise CertError(
            "El certificado de " + info["name"] + " caducó el "
            + _fmt_date(dt.datetime.fromisoformat(info["notAfter"]))
            + ". No se puede firmar con un certificado caducado.")
    if info["notYetValid"]:
        raise CertError(
            "El certificado de " + info["name"] + " no es válido hasta el "
            + _fmt_date(dt.datetime.fromisoformat(info["notBefore"])) + ".")


# ================================================================ certificado .pfx
def _password(cert_spec):
    """La contraseña viaja en una variable de entorno; si no, en la orden."""
    value = os.environ.get(PASSWORD_ENV)
    if not value:
        value = cert_spec.get("password") or ""
    return value


def _is_ca(cert):
    from cryptography import x509
    try:
        return cert.extensions.get_extension_for_class(x509.BasicConstraints).value.ca
    except Exception:
        return False


def _load_pfx(cert_spec):
    """(key, leaf, extra_certs) de un .pfx/.p12, con errores en castellano."""
    from asn1crypto import pkcs12 as asn1_pkcs12
    from cryptography.hazmat.primitives.serialization import pkcs12

    path = cert_spec.get("path")
    if not path or not os.path.isfile(path):
        raise CertError(f"No se encuentra el archivo del certificado: {path}")
    with open(path, "rb") as fh:
        data = fh.read()

    # ¿Es un PKCS#12? (la parte cifrada no se puede leer sin contraseña,
    # pero la estructura exterior sí)
    try:
        asn1_pkcs12.Pfx.load(data)["auth_safe"]["content_type"].native
    except Exception:
        raise CertError("El archivo no es un certificado válido (.pfx o .p12).")

    password = _password(cert_spec)
    attempts = [password.encode("utf-8")] if password else [None, b""]
    last = None
    for pw in attempts:
        try:
            key, leaf, extra = pkcs12.load_key_and_certificates(data, pw)
            break
        except ValueError as exc:
            last = exc
        except Exception as exc:  # algoritmo no soportado, etc.
            raise CertError(f"No se pudo abrir el certificado: {exc}")
    else:
        if password:
            raise CertError("La contraseña del certificado no es correcta.")
        raise CertError("El certificado está protegido con contraseña. "
                        "Escríbela para poder usarlo.") from last

    extra = list(extra or [])
    if leaf is None:
        # Sin clave privada el PKCS#12 trae los certificados sueltos:
        # el del firmante es el que no es de una autoridad.
        ends = [c for c in extra if not _is_ca(c)]
        if ends:
            leaf = ends[0]
            extra = [c for c in extra if c is not leaf]
    if leaf is None:
        raise CertError("El archivo no contiene ningún certificado.")
    return key, leaf, extra


def _pfx_signer(key, leaf, extra):
    from asn1crypto import keys as asn1_keys, x509 as asn1_x509
    from cryptography.hazmat.primitives import serialization
    from pyhanko.sign import signers
    from pyhanko_certvalidator.registry import SimpleCertificateStore

    der = serialization.Encoding.DER
    key_info = asn1_keys.PrivateKeyInfo.load(key.private_bytes(
        der, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    return signers.SimpleSigner(
        signing_cert=asn1_x509.Certificate.load(leaf.public_bytes(der)),
        signing_key=key_info,
        cert_registry=SimpleCertificateStore.from_certs(
            [asn1_x509.Certificate.load(c.public_bytes(der)) for c in extra]),
    )


# ================================================== almacén de certificados (Windows)
# Bootstrap: el script real llega por stdin y los datos por variables de
# entorno, así el script es siempre ASCII fijo y no hay que escapar nada.
_PS_BOOTSTRAP = "$s=[Console]::In.ReadToEnd(); & ([scriptblock]::Create($s))"

_PS_COMMON = r"""
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
Add-Type -AssemblyName System.Security
function Out-Result($obj) { [Console]::Out.Write(($obj | ConvertTo-Json -Compress -Depth 4)) }
function Find-SigningCert([string]$thumb) {
    # Prueba: certificado cargado de un .pfx, sin tocar el almacén.
    if ($env:SCANNERAPP_TEST_STORE_PFX) {
        $flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
        return New-Object System.Security.Cryptography.X509Certificates.X509Certificate2(
            $env:SCANNERAPP_TEST_STORE_PFX, $env:SCANNERAPP_TEST_STORE_PFX_PASSWORD, $flags)
    }
    $t = ($thumb -replace '[^0-9A-Fa-f]', '').ToUpperInvariant()
    foreach ($loc in 'CurrentUser', 'LocalMachine') {
        $store = New-Object System.Security.Cryptography.X509Certificates.X509Store('My', $loc)
        try {
            $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]'ReadOnly, OpenExistingOnly')
            $found = $store.Certificates.Find(
                [System.Security.Cryptography.X509Certificates.X509FindType]::FindByThumbprint, $t, $false)
            if ($found.Count -gt 0) { return $found[0] }
        } catch {
        } finally { $store.Close() }
    }
    return $null
}
function Get-TestExtraCerts {
    # Prueba: los certificados de la cadena que vienen en el .pfx de prueba
    # (en uso real, X509Chain los encuentra en los almacenes de Windows).
    $col = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2Collection
    if ($env:SCANNERAPP_TEST_STORE_PFX) {
        $col.Import($env:SCANNERAPP_TEST_STORE_PFX, $env:SCANNERAPP_TEST_STORE_PFX_PASSWORD,
            [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet)
    }
    return ,$col
}
"""

_PS_INFO = _PS_COMMON + r"""
try {
    $cert = Find-SigningCert $env:SCANNERAPP_PS_THUMB
    if (-not $cert) { Out-Result @{ error = 'notfound' }; return }
    $chain = New-Object System.Security.Cryptography.X509Certificates.X509Chain
    $chain.ChainPolicy.RevocationMode = [System.Security.Cryptography.X509Certificates.X509RevocationMode]::NoCheck
    $chain.ChainPolicy.VerificationFlags = [System.Security.Cryptography.X509Certificates.X509VerificationFlags]::AllFlags
    $extra = Get-TestExtraCerts
    if ($extra.Count -gt 0) { [void]$chain.ChainPolicy.ExtraStore.AddRange($extra) }
    [void]$chain.Build($cert)
    $ders = @()
    foreach ($el in $chain.ChainElements) {
        if ($el.Certificate.Thumbprint -ne $cert.Thumbprint) { $ders += [Convert]::ToBase64String($el.Certificate.RawData) }
    }
    Out-Result @{ cert = [Convert]::ToBase64String($cert.RawData); chain = $ders; hasPrivateKey = [bool]$cert.HasPrivateKey }
} catch {
    Out-Result @{ error = 'other'; message = $_.Exception.Message }
}
"""

_PS_SIGN = _PS_COMMON + r"""
try {
    $cert = Find-SigningCert $env:SCANNERAPP_PS_THUMB
    if (-not $cert) { Out-Result @{ error = 'notfound' }; return }
    if (-not $cert.HasPrivateKey) { Out-Result @{ error = 'nokey' }; return }
    $bytes = [Convert]::FromBase64String($env:SCANNERAPP_PS_DATA)
    $hash = New-Object System.Security.Cryptography.HashAlgorithmName($env:SCANNERAPP_PS_HASH)
    $sig = $null
    $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
    if ($rsa) {
        try {
            $sig = $rsa.SignData($bytes, $hash, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
        } catch [System.Security.Cryptography.CryptographicException] {
            # Claves CAPI antiguas (PROV_RSA_FULL) no saben de SHA-256:
            # se reabre el mismo contenedor con el proveedor RSA/AES.
            if (-not ($rsa -is [System.Security.Cryptography.RSACryptoServiceProvider])) { throw }
            $ci = $rsa.CspKeyContainerInfo
            if ($ci.HardwareDevice) { throw }
            $p = New-Object System.Security.Cryptography.CspParameters(24, $null, $ci.KeyContainerName)
            $p.KeyNumber = [int]$ci.KeyNumber
            if ($ci.MachineKeyStore) { $p.Flags = [System.Security.Cryptography.CspProviderFlags]::UseMachineKeyStore }
            $p.Flags = $p.Flags -bor [System.Security.Cryptography.CspProviderFlags]::UseExistingKey
            $rsa2 = New-Object System.Security.Cryptography.RSACryptoServiceProvider($p)
            $sig = $rsa2.SignData($bytes, $hash, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
        }
        Out-Result @{ kind = 'rsa'; signature = [Convert]::ToBase64String($sig) }
        return
    }
    $ec = [System.Security.Cryptography.X509Certificates.ECDsaCertificateExtensions]::GetECDsaPrivateKey($cert)
    if ($ec) {
        $sig = $ec.SignData($bytes, $hash)
        Out-Result @{ kind = 'ecdsa'; signature = [Convert]::ToBase64String($sig) }
        return
    }
    Out-Result @{ error = 'unsupported' }
} catch {
    $e = $_.Exception
    while ($e.InnerException) { $e = $e.InnerException }
    $code = 0
    try { $code = $e.HResult } catch {}
    Out-Result @{ error = 'other'; message = $e.Message; hresult = $code }
}
"""

# HRESULTs que significan «el usuario canceló» (diálogo del PIN, etc.)
_CANCELLED = {0x800704C7, 0x8010006E, 0x80090036}


def _powershell(script, env_extra, timeout=None):
    """Ejecuta un script de PowerShell 5.1 y devuelve su JSON de salida."""
    env = dict(os.environ)
    env.update(env_extra)
    exe = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"),
                       "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    if not os.path.isfile(exe):
        exe = "powershell.exe"
    try:
        proc = subprocess.run(
            [exe, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
             "-Command", _PS_BOOTSTRAP],
            input=script.encode("utf-8"), capture_output=True, env=env, timeout=timeout,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except FileNotFoundError:
        raise CertError("No se encontró Windows PowerShell, necesario para usar "
                        "los certificados instalados en Windows.")
    except subprocess.TimeoutExpired:
        raise CertError("El almacén de certificados de Windows no respondió a tiempo.")
    out = proc.stdout.decode("utf-8", errors="replace").strip()
    # Algo podría escribir antes; el resultado es la última línea JSON.
    last = next((line for line in reversed(out.splitlines()) if line.startswith("{")), "")
    try:
        return json.loads(last)
    except Exception:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise CertError("No se pudo usar el almacén de certificados de Windows. "
                        + (err.splitlines()[-1] if err else out[-300:]))


def _store_error(result):
    kind = result.get("error")
    if kind == "notfound":
        return CertError("No se encuentra el certificado en el almacén de Windows. "
                         "Puede que se haya retirado la tarjeta o se haya borrado.")
    if kind == "nokey":
        return CertError("El certificado no tiene clave privada en este equipo; "
                         "no sirve para firmar.")
    if kind == "unsupported":
        return CertError("El tipo de clave del certificado no está soportado "
                         "(solo RSA o ECDSA).")
    code = (result.get("hresult") or 0) & 0xFFFFFFFF
    if code in _CANCELLED:
        return CertError("Se canceló la firma (no se introdujo el PIN o se cerró el diálogo).")
    return CertError("Windows no pudo firmar con el certificado: "
                     + (result.get("message") or "error desconocido"))


def _store_identity(cert_spec):
    """Certificado del almacén: (leaf, cadena) como cryptography.x509."""
    from cryptography import x509

    thumb = (cert_spec.get("thumbprint") or "").strip()
    if not thumb and not os.environ.get(TEST_STORE_PFX_ENV):
        raise CertError("No se indicó qué certificado usar.")
    result = _powershell(_PS_INFO, {"SCANNERAPP_PS_THUMB": thumb}, timeout=60)
    if result.get("error"):
        raise _store_error(result)
    leaf = x509.load_der_x509_certificate(base64.b64decode(result["cert"]))
    chain = [x509.load_der_x509_certificate(base64.b64decode(c))
             for c in (result.get("chain") or [])]
    return leaf, chain, bool(result.get("hasPrivateKey")), thumb


def _store_signer_class():
    from asn1crypto import algos
    from pyhanko.sign import signers

    class WindowsStoreSigner(signers.Signer):
        """pyHanko Signer whose private key lives in the Windows store.

        Only the raw signature is delegated to .NET (through PowerShell); CMS,
        PAdES attributes and timestamps are pyHanko's job as usual.
        """

        def __init__(self, thumbprint, signing_cert, other_certs):
            from pyhanko_certvalidator.registry import SimpleCertificateStore

            self.thumbprint = thumbprint
            algo = signing_cert.public_key.algorithm  # 'rsa' | 'ec'
            if algo == "rsa":
                self.key_kind, mech = "rsa", "sha256_rsa"
            elif algo == "ec":
                self.key_kind, mech = "ecdsa", "sha256_ecdsa"
            else:
                raise CertError("El tipo de clave del certificado no está soportado "
                                "(solo RSA o ECDSA).")
            self.key_bytes = (signing_cert.public_key.bit_size + 7) // 8
            super().__init__(
                signing_cert=signing_cert,
                cert_registry=SimpleCertificateStore.from_certs(other_certs),
                signature_mechanism=algos.SignedDigestAlgorithm({"algorithm": mech}),
            )

        def _ecdsa_der(self, r, s):
            return algos.DSASignature({"r": r, "s": s}).dump()

        async def async_sign_raw(self, data, digest_algorithm, dry_run=False):
            if dry_run:
                # Firma ficticia del tamaño máximo, para reservar el hueco.
                if self.key_kind == "rsa":
                    return bytes(self.key_bytes)
                top = (1 << (8 * self.key_bytes)) - 1
                return self._ecdsa_der(top, top)
            hash_name = digest_algorithm.replace("-", "").upper()  # sha256 -> SHA256
            result = await asyncio.to_thread(
                _powershell, _PS_SIGN,
                {"SCANNERAPP_PS_THUMB": self.thumbprint,
                 "SCANNERAPP_PS_DATA": base64.b64encode(data).decode("ascii"),
                 "SCANNERAPP_PS_HASH": hash_name})
            if result.get("error"):
                raise _store_error(result)
            raw = base64.b64decode(result["signature"])
            if result.get("kind") == "ecdsa":
                # .NET devuelve r||s (IEEE P1363); CMS quiere DER
                return algos.DSASignature.from_p1363(raw).dump()
            return raw

    return WindowsStoreSigner


# ====================================================================== identidad
def _load_identity(cert_spec, need_key):
    """Returns (info, signer-or-None, leaf) for a pfx or a store certificate."""
    from asn1crypto import x509 as asn1_x509
    from cryptography.hazmat.primitives import serialization

    kind = (cert_spec or {}).get("kind")
    if kind == "pfx":
        key, leaf, extra = _load_pfx(cert_spec)
        info = _describe(leaf)
        info["hasPrivateKey"] = key is not None
        if not need_key:
            return info, None, leaf
        if key is None:
            raise CertError("El archivo del certificado no contiene la clave privada; "
                            "no sirve para firmar.")
        return info, _pfx_signer(key, leaf, extra), leaf
    if kind == "store":
        leaf, chain, has_key, thumb = _store_identity(cert_spec)
        info = _describe(leaf)
        info["hasPrivateKey"] = has_key
        if not need_key:
            return info, None, leaf
        if not has_key:
            raise CertError("El certificado no tiene clave privada en este equipo; "
                            "no sirve para firmar.")
        der = serialization.Encoding.DER
        signer = _store_signer_class()(
            thumb, asn1_x509.Certificate.load(leaf.public_bytes(der)),
            [asn1_x509.Certificate.load(c.public_bytes(der)) for c in chain])
        return info, signer, leaf
    raise CertError("No se indicó el certificado con el que firmar.")


def cert_info(spec):
    """op «cert-info»: datos del certificado, sin firmar nada."""
    info, _, _ = _load_identity(spec.get("cert"), need_key=False)
    _emit("cert-info", info)


# ===================================================================== apariencia
def _acrobat_date(when):
    """2026.10.13 12:34:56 +02'00' (hora local), como la pone Acrobat."""
    off = when.utcoffset() or dt.timedelta(0)
    minutes = int(off.total_seconds() // 60)
    sign = "+" if minutes >= 0 else "-"
    minutes = abs(minutes)
    return when.strftime("%Y.%m.%d %H:%M:%S") + f" {sign}{minutes // 60:02d}'{minutes % 60:02d}'"


def _font():
    for path in FONT_FILES:
        if os.path.isfile(path):
            try:
                return fitz.Font(fontfile=path)
            except Exception:
                pass
    return fitz.Font("helv")


def _tokens(text):
    """Palabras; un guion suelto se queda pegado a la anterior («NOMBRE -»)."""
    words = []
    for word in text.split():
        if word in ("-", "–") and words:
            words[-1] += " " + word
        else:
            words.append(word)
    return words


def _wrap(paragraphs, font, size, width):
    """Líneas a ese tamaño, o None si alguna palabra no cabe a lo ancho."""
    lines = []
    for para in paragraphs:
        current = ""
        for word in _tokens(para):
            trial = f"{current} {word}" if current else word
            if font.text_length(trial, size) <= width:
                current = trial
                continue
            if not current or font.text_length(word, size) > width:
                return None
            lines.append(current)
            current = word
        lines.append(current)
    return lines


def _fit(paragraphs, font, rect, max_size, leading=1.18):
    """Tamaño más grande con el que el texto cabe entero en el rectángulo."""
    lo, hi, best = 1.0, max(1.0, max_size), None
    for _ in range(18):
        size = (lo + hi) / 2
        lines = _wrap(paragraphs, font, size, rect.width)
        if lines is not None and len(lines) * size * leading <= rect.height:
            best, lo = (size, lines), size
        else:
            hi = size
    if best is None:
        size = 1.0
        best = (size, _wrap(paragraphs, font, size, rect.width) or paragraphs)
    return best


def _draw_text(page, rect, paragraphs, font, max_size, leading=1.18):
    size, lines = _fit(paragraphs, font, rect, max_size, leading)
    line_h = size * leading
    block_h = len(lines) * line_h
    top = rect.y0 + (rect.height - block_h) / 2  # centrado en vertical
    asc = font.ascender if font.ascender > 0 else 0.8
    # el hueco que deja el interlineado se reparte arriba y abajo
    y = top + (line_h - size) / 2 + asc * size
    tw = fitz.TextWriter(page.rect)
    for line in lines:
        tw.append((rect.x0, y), line, font=font, fontsize=size)
        y += line_h
    tw.write_text(page, color=(0, 0, 0))


def _image_bytes(image):
    if isinstance(image, str) and image.startswith("data:"):
        payload = image.split(",", 1)[1] if "," in image else ""
        return base64.b64decode(payload)
    if not os.path.isfile(image):
        raise CertError(f"No se encuentra la imagen de la firma: {image}")
    with open(image, "rb") as fh:
        return fh.read()


def _appearance_pdf(path, width, height, rotation, signer, details, appearance):
    """One-page PDF, exactly the size of the box, with Acrobat's layout.

    Transparent background, no border: on the left the signer's name in big
    letters (or the handwritten signature), on the right the small details.
    ``width``/``height`` are the box as the user sees it; when the page has a
    /Rotate, the drawing is turned so that it reads upright on screen.
    """
    font = _font()
    image = appearance.get("image")
    graphic = appearance.get("graphic")
    if graphic is None:
        # Formato anterior: {name, details, image}
        graphic = "image" if image else ("name" if appearance.get("name", True) else "none")
    if graphic == "image" and not image:
        graphic = "name"
    left_kind = graphic if graphic in ("image", "name") else None
    show_details = bool(details)
    if not left_kind and not show_details:
        left_kind = "name"  # una firma visible tiene que mostrar algo

    doc = fitz.open()
    page = doc.new_page(width=width, height=height)
    pad = min(width, height) * 0.06
    inner = fitz.Rect(pad, pad, width - pad, height - pad)
    gap = max(pad, width * 0.03)
    if left_kind and show_details:
        mid = inner.x0 + inner.width / 2
        left = fitz.Rect(inner.x0, inner.y0, mid - gap / 2, inner.y1)
        right = fitz.Rect(mid + gap / 2, inner.y0, inner.x1, inner.y1)
    elif left_kind:
        left, right = inner, None
    else:
        left, right = None, inner

    if left_kind == "image":
        # Encajada a mano, centrada y sin deformar: keep_proportion de PyMuPDF
        # estiraba algunos PNG con transparencia (un logo redondo salía ovalado).
        data = _image_bytes(image)
        pix = fitz.Pixmap(data)
        scale = min(left.width / max(1, pix.width), left.height / max(1, pix.height))
        w, h = pix.width * scale, pix.height * scale
        cx, cy = (left.x0 + left.x1) / 2, (left.y0 + left.y1) / 2
        page.insert_image(fitz.Rect(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2),
                          stream=data, keep_proportion=False)
    elif left_kind == "name":
        _draw_text(page, left, [signer], font, max_size=left.height, leading=1.12)
    if right is not None:
        # Con pocas líneas (sin etiquetas, por ejemplo) la letra puede crecer
        # algo más, como en Acrobat; con muchas, la limita el propio alto.
        _draw_text(page, right, details, font,
                   max_size=max(4.0, min(right.height / max(3.2, len(details) + 0.6), 14.0)))

    try:
        doc.subset_fonts()
    except Exception:
        pass

    if rotation:
        # Página girada: la apariencia se dibuja en el espacio sin girar.
        final = fitz.open()
        w, h = (height, width) if rotation in (90, 270) else (width, height)
        target = final.new_page(width=w, height=h)
        target.show_pdf_page(target.rect, doc, 0, rotate=rotation)
        doc.close()
        doc = final
    doc.save(path, garbage=3, deflate=True)
    doc.close()


def _details(appearance, cn, dn, when, reason, location):
    """Las líneas de texto del sello, según el estilo.

    ``appearance["text"]`` dice cuáles van (como «Configurar texto» de Acrobat):
    name, date, reason, location, dn y labels (las etiquetas «Firmado
    digitalmente por», «Fecha:»…). Sin ``text`` es el formato anterior:
    todo con etiquetas, o nada si ``details`` es False.
    """
    text = appearance.get("text")
    if text is None:
        if appearance.get("details", True) is False:
            return []
        text = {"name": True, "date": True, "reason": True, "location": True,
                "dn": False, "labels": True}
    labels = bool(text.get("labels", True))
    lines = []
    if text.get("name", True):
        if labels:
            lines.append("Firmado digitalmente por")
        lines.append(cn)
    if text.get("dn") and dn:
        lines.append(("DN: " if labels else "") + dn)
    if text.get("reason", True) and reason:
        lines.append(("Motivo: " if labels else "") + reason)
    if text.get("location", True) and location:
        lines.append(("Ubicación: " if labels else "") + location)
    if text.get("date", True):
        lines.append(("Fecha: " if labels else "") + _acrobat_date(when))
    return lines


# ===================================================================== documento
def _inspect(data, page_index, rel_rect):
    """Field names in use, page count and the box in PDF user space."""
    doc = fitz.open(stream=data, filetype="pdf")
    try:
        if doc.needs_pass or doc.is_encrypted:
            raise CertError("El documento está protegido con contraseña; "
                            "quítala antes de firmarlo.")
        names = set()
        for page in doc:
            for widget in page.widgets() or []:
                if widget.field_name:
                    names.add(widget.field_name)
        if not 0 <= page_index < doc.page_count:
            raise CertError(f"La página {page_index + 1} no existe en el documento.")
        box = None
        view_size = None
        rotation = 0
        if rel_rect:
            page = doc[page_index]
            rotation = page.rotation % 360
            pr = page.rect  # tal como se ve (con /Rotate aplicado)
            x0, x1 = sorted(min(1.0, max(0.0, float(v))) for v in (rel_rect[0], rel_rect[2]))
            y0, y1 = sorted(min(1.0, max(0.0, float(v))) for v in (rel_rect[1], rel_rect[3]))
            view = fitz.Rect(pr.x0 + x0 * pr.width, pr.y0 + y0 * pr.height,
                             pr.x0 + x1 * pr.width, pr.y0 + y1 * pr.height)
            if view.width < 4 or view.height < 4:
                raise CertError("El recuadro de la firma es demasiado pequeño.")
            pdf_rect = (view * page.derotation_matrix * ~page.transformation_matrix)
            pdf_rect.normalize()
            box = (pdf_rect.x0, pdf_rect.y0, pdf_rect.x1, pdf_rect.y1)
            view_size = (view.width, view.height)
        return names, box, view_size, rotation
    finally:
        doc.close()


def _field_name(wanted, names):
    base = (wanted or "").strip()
    if base and base not in names:
        return base
    stem = base.rstrip("0123456789") or "Firma"  # «Firma1» ocupado -> «Firma2»
    n = 1
    while f"{stem}{n}" in names:
        n += 1
    return f"{stem}{n}"


async def _timestamper(warnings):
    from pyhanko.sign import timestamps

    for url in TSA_URLS:
        ts = timestamps.HTTPTimeStamper(url, timeout=15)
        try:
            # pide un sello de prueba: sirve de comprobación y pyHanko lo
            # reutiliza para calcular el hueco de la firma
            await ts.async_dummy_response("sha256")
            return ts
        except Exception:
            continue
    warnings.append("No se pudo contactar con el servidor de sellado de tiempo; "
                    "la firma se ha hecho sin sello de tiempo (la fecha es la del equipo).")
    return None


async def _sign_async(spec, data, output, warnings):
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
    from pyhanko.sign import fields, signers
    from pyhanko.sign.validation import read_certification_data
    from pyhanko.stamp import StaticStampStyle
    from pyhanko.pdf_utils import layout

    _progress("Leyendo el certificado…", 5)
    info, signer, _ = _load_identity(spec.get("cert"), need_key=True)
    _check_validity(info)
    cn = info["name"]

    _progress("Preparando el documento…", 20)
    page_index = int(spec.get("page") or 0)
    names, box, view_size, rotation = _inspect(data, page_index, spec.get("rect"))

    try:
        writer = IncrementalPdfFileWriter(io.BytesIO(data))
    except Exception:
        writer = IncrementalPdfFileWriter(io.BytesIO(data), strict=False)
    if writer.prev.encrypted:
        raise CertError("El documento está protegido con contraseña; quítala antes de firmarlo.")

    existing = list(fields.enumerate_sig_fields(writer.prev))
    names.update(name for name, _, _ in existing)
    already_signed = any(value is not None for _, value, _ in existing)
    try:
        docmdp = read_certification_data(writer.prev)
    except Exception:
        docmdp = None
    if docmdp is not None and docmdp.permission == fields.MDPPerm.NO_CHANGES:
        raise CertError("El documento está certificado y bloqueado por una firma anterior; "
                        "no admite más firmas.")

    field_name = _field_name(spec.get("fieldName"), names)
    lock = bool(spec.get("lock"))
    # La firma de certificación (DocMDP) solo puede ser la primera del documento;
    # si ya hay firmas, se bloquea igual que Acrobat: con el /Lock del campo.
    certify = lock and not already_signed
    reason = (spec.get("reason") or "").strip() or None
    location = (spec.get("location") or "").strip() or None

    field_spec = fields.SigFieldSpec(
        sig_field_name=field_name,
        on_page=page_index,
        box=box,
        field_mdp_spec=fields.FieldMDPSpec(fields.FieldMDPAction.ALL) if lock and not certify else None,
        doc_mdp_update_value=fields.MDPPerm.NO_CHANGES if lock and not certify else None,
    )

    timestamper = None
    if spec.get("timestamp"):
        _progress("Conectando con el servidor de sellado de tiempo…", 35)
        timestamper = await _timestamper(warnings)

    meta = signers.PdfSignatureMetadata(
        field_name=field_name,
        md_algorithm="sha256",
        subfilter=fields.SigSeedSubFilter.PADES,
        reason=reason,
        location=location,
        name=cn,
        certify=certify,
        docmdp_permissions=fields.MDPPerm.NO_CHANGES if certify else fields.MDPPerm.FILL_FORMS,
    )

    tmp_dir = tempfile.mkdtemp(prefix="scannerapp_sign_")
    try:
        style = None
        if box is not None:
            _progress("Dibujando la firma…", 45)
            when = dt.datetime.now().astimezone()
            appearance = spec.get("appearance") or {}
            details = _details(appearance, cn, info.get("dn") or "", when, reason, location)
            ap_path = os.path.join(tmp_dir, "apariencia.pdf")
            _appearance_pdf(ap_path, view_size[0], view_size[1], rotation, cn, details,
                            appearance)
            style = StaticStampStyle.from_pdf_file(
                ap_path, border_width=0, background_opacity=1.0,
                background_layout=layout.SimpleBoxLayoutRule(
                    x_align=layout.AxisAlignment.ALIGN_MID,
                    y_align=layout.AxisAlignment.ALIGN_MID,
                    margins=layout.Margins.uniform(0),
                    inner_content_scaling=layout.InnerScaling.STRETCH_TO_FIT))

        pdf_signer = signers.PdfSigner(meta, signer, timestamper=timestamper,
                                       stamp_style=style, new_field_spec=field_spec)
        _progress("Firmando…", 60)
        buf = io.BytesIO()
        await pdf_signer.async_sign_pdf(writer, output=buf)
    finally:
        import shutil
        shutil.rmtree(tmp_dir, ignore_errors=True)

    _progress("Guardando el documento firmado…", 90)
    folder = os.path.dirname(os.path.abspath(output))
    fd, tmp_out = tempfile.mkstemp(prefix=".firmando_", suffix=".pdf", dir=folder)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(buf.getvalue())
        os.replace(tmp_out, output)
    except PermissionError:
        try:
            os.remove(tmp_out)
        except OSError:
            pass
        raise CertError("No se pudo guardar el documento firmado: el archivo está "
                        "abierto en otro programa o no hay permiso para escribir ahí.")
    except Exception:
        try:
            os.remove(tmp_out)
        except OSError:
            pass
        raise
    return cn


def sign(spec, output):
    """op «digital-sign»: firma ``spec['source']`` y la deja en ``output``."""
    source = spec.get("source")
    if not source or not os.path.isfile(source):
        raise CertError(f"No se encuentra el documento: {source}")
    if not output:
        raise CertError("No se indicó dónde guardar el documento firmado.")
    if os.path.normcase(os.path.abspath(source)) == os.path.normcase(os.path.abspath(output)):
        raise CertError("El documento firmado tiene que guardarse en un archivo distinto.")
    with open(source, "rb") as fh:
        data = fh.read()

    warnings = []
    try:
        cn = asyncio.run(_sign_async(spec, data, output, warnings))
    except CertError:
        raise
    except Exception as exc:
        # Los errores de pyHanko vienen en inglés: se da contexto en castellano.
        cause = exc
        while cause.__cause__ is not None and not isinstance(cause, CertError):
            cause = cause.__cause__
        if isinstance(cause, CertError):
            raise cause
        raise Exception(f"No se pudo firmar el documento: {exc}") from exc

    _progress("Documento firmado", 100)
    _emit("complete", {"path": output, "warnings": warnings, "signer": cn})
