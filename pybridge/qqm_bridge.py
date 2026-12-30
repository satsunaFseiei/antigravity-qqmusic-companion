#!/usr/bin/env python3
"""Python protocol bridge for Antigravity qqmusic-companion (qqmusic-api-python >= 0.9.1).

All subcommands emit a single JSON object to stdout. Credentials are persisted
atomically on disk and secret token fields are NEVER echoed back to stdout.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import hashlib
import hmac
import json
import os
import re
import struct
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import qqmusic_api
from qqmusic_api import (
    ApiDataError,
    ApiException,
    CgiApiException,
    Client,
    Credential,
    CredentialExpiredError,
    CredentialInvalidError,
    CredentialRefreshError,
    HTTPError,
    LoginAccountRestrictedError,
    LoginAuthExpiredError,
    LoginDeviceLimitError,
    LoginError,
    LoginRateLimitError,
    NetworkError,
    RatelimitedError,
    TimeoutNetworkError,
)
from qqmusic_api.models.comment import AddCommentResponse, CommentBizType
from qqmusic_api.models.login import QR, QRCodeLoginEvents, QRLoginType
from qqmusic_api.modules.search import SearchType
from qqmusic_api.modules.singer import AlbumFilterType, OrderType

DEFAULT_DATA_DIR = Path(os.environ.get("QQM_AI_DATA_DIR") or (Path.home() / ".qqmusic-ai"))
DEFAULT_CRED_FILE = DEFAULT_DATA_DIR / "credentials.json"
DEFAULT_QR_DIR = DEFAULT_DATA_DIR / "qr-sessions"
DEFAULT_QR_IMAGE = DEFAULT_DATA_DIR / "qr-latest.png"

QR_TYPE_MAP = {
    "qq": QRLoginType.QQ,
    "wx": QRLoginType.WX,
    "mobile": QRLoginType.MOBILE,
}

SEARCH_TYPE_MAP = {
    "song": SearchType.SONG,
    "singer": SearchType.SINGER,
    "album": SearchType.ALBUM,
    "songlist": SearchType.SONGLIST,
    "playlist": SearchType.SONGLIST,
    "mv": SearchType.MV,
    "lyric": SearchType.LYRIC,
}

BIZ_TYPE_MAP = {
    "song": CommentBizType.SONG,
    "album": CommentBizType.ALBUM,
    "playlist": CommentBizType.PLAYLIST,
    "songlist": CommentBizType.PLAYLIST,
    "mv": CommentBizType.MV,
}

EVENT_STATUS_MAP = {
    QRCodeLoginEvents.SCAN: "waiting",
    QRCodeLoginEvents.CONF: "scanned",
    QRCodeLoginEvents.DONE: "success",
    QRCodeLoginEvents.TIMEOUT: "expired",
    QRCodeLoginEvents.REFUSE: "refused",
}


def emit(obj: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def atomic_write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def atomic_write_bytes(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(payload)
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            try:
                os.unlink(tmp_name)
            except OSError:
                pass


def load_credential(cred_file: Path) -> Credential | None:
    if not cred_file.exists():
        return None
    try:
        raw = json.loads(cred_file.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return None
        return Credential.model_validate(raw)
    except Exception:
        return None


def cred_is_valid(cred: Credential | None) -> bool:
    if cred is None:
        return False
    return bool(cred.is_valid() if callable(cred.is_valid) else cred.is_valid)


def cred_is_expired(cred: Credential | None) -> bool:
    if cred is None:
        return True
    return bool(cred.is_expired() if callable(cred.is_expired) else cred.is_expired)


def save_credential(cred_file: Path, cred: Credential) -> None:
    atomic_write_json(cred_file, cred.model_dump())


def safe_account(cred: Credential, name: str = "", avatar: str = "") -> dict[str, Any]:
    return {
        "musicid": cred.musicid,
        "encryptUin": cred.encrypt_uin or "",
        "loginType": cred.login_type,
        "name": name or (f"QQ音乐用户_{cred.musicid}" if cred.musicid else "未命名账号"),
        "avatar": avatar or "",
        "isValid": cred_is_valid(cred),
        "isExpired": cred_is_expired(cred),
    }


def qr_session_path(qr_dir: Path, qr_id: str) -> Path:
    safe_id = "".join(ch for ch in qr_id if ch.isalnum() or ch in ("-", "_"))
    if not safe_id:
        raise ValueError("无效的二维码会话 ID")
    return qr_dir / f"{safe_id}.json"


def _singers_text(singers: Any) -> str:
    if isinstance(singers, list):
        names = []
        for s in singers:
            if isinstance(s, dict):
                names.append(str(s.get("name") or s.get("title") or ""))
            else:
                names.append(str(getattr(s, "name", None) or getattr(s, "title", None) or ""))
        return " / ".join(n for n in names if n)
    if isinstance(singers, str):
        return singers
    return ""


def _h5_url(kind: str, ident: Any) -> str:
    if not ident:
        return ""
    if kind == "song":
        return f"https://i2.y.qq.com/a/song/{ident}"
    if kind == "album":
        return f"https://i2.y.qq.com/a/album/{ident}"
    if kind in ("playlist", "songlist"):
        return f"https://i2.y.qq.com/a/playlist/{ident}"
    if kind == "singer":
        return f"https://i2.y.qq.com/a/singer/{ident}"
    if kind == "mv":
        return f"https://i2.y.qq.com/a/mv/{ident}"
    return ""


def _normalize_song(song: Any) -> dict[str, Any]:
    d = song.model_dump() if hasattr(song, "model_dump") else (song if isinstance(song, dict) else {})
    alb = d.get("album") or {}
    mid = str(d.get("mid") or "")
    return {
        "kind": "song",
        "id": int(d.get("id") or 0),
        "mid": mid,
        "name": str(d.get("name") or d.get("title") or ""),
        "subtitle": str(d.get("subtitle") or ""),
        "singer": _singers_text(d.get("singer")),
        "album": str(alb.get("name") or alb.get("title") or ""),
        "albumId": int(alb.get("id") or 0),
        "albumMid": str(alb.get("mid") or ""),
        "publicTime": str(d.get("time_public") or alb.get("time_public") or ""),
        "interval": int(d.get("interval") or 0),
        "h5Url": _h5_url("song", mid),
    }


def _normalize_album_search(alb: Any) -> dict[str, Any]:
    d = alb.model_dump() if hasattr(alb, "model_dump") else (alb if isinstance(alb, dict) else {})
    mid = str(d.get("mid") or "")
    singer = _singers_text(d.get("singer_list") or d.get("singer"))
    return {
        "kind": "album",
        "id": int(d.get("id") or 0),
        "mid": mid,
        "name": str(d.get("name") or d.get("title") or ""),
        "subtitle": str(d.get("subtitle") or ""),
        "singer": singer,
        "publicTime": str(d.get("time_public") or ""),
        "description": str(d.get("description") or d.get("description2") or "")[:300],
        "h5Url": str(d.get("url") or "") or _h5_url("album", mid),
    }


def _normalize_songlist_search(pl: Any) -> dict[str, Any]:
    d = pl.model_dump() if hasattr(pl, "model_dump") else (pl if isinstance(pl, dict) else {})
    pid = int(d.get("id") or 0)
    return {
        "kind": "playlist",
        "id": pid,
        "mid": str(pid) if pid else "",
        "name": str(d.get("title") or ""),
        "singer": str(d.get("nickname") or d.get("creator_nick") or ""),
        "songNum": int(d.get("songnum") or 0),
        "listenNum": int(d.get("listennum") or 0),
        "description": str(d.get("desc") or "")[:300],
        "h5Url": _h5_url("playlist", pid),
    }


def _normalize_singer_search(sg: Any) -> dict[str, Any]:
    d = sg.model_dump() if hasattr(sg, "model_dump") else (sg if isinstance(sg, dict) else {})
    mid = str(d.get("mid") or "")
    return {
        "kind": "singer",
        "id": int(d.get("id") or 0),
        "mid": mid,
        "name": str(d.get("name") or d.get("title") or ""),
        "songNum": int(d.get("song_num") or 0),
        "albumNum": int(d.get("album_num") or 0),
        "h5Url": _h5_url("singer", mid),
    }


def _normalize_comment(cm: Any) -> dict[str, Any]:
    d = cm.model_dump() if hasattr(cm, "model_dump") else (cm if isinstance(cm, dict) else {})
    raw_subs = d.get("sub_comments") or d.get("SubComments") or []
    subs: list[dict[str, Any]] = []
    for sc in raw_subs:
        if not isinstance(sc, dict):
            continue
        parent = sc.get("ParentComment") or sc.get("parent_comment") or {}
        if not isinstance(parent, dict):
            parent = {}
        subs.append(
            {
                "id": str(sc.get("CmId") or sc.get("cmid") or ""),
                "nick": str(sc.get("Nick") or sc.get("nick") or ""),
                "encryptUin": str(sc.get("EncryptUin") or sc.get("encrypt_uin") or ""),
                "content": str(sc.get("Content") or sc.get("content") or ""),
                "pic": str(sc.get("Pic") or sc.get("pic") or ""),
                "picSize": str(sc.get("PicSize") or sc.get("pic_size") or ""),
                "emoPic": str(sc.get("EmoPic") or sc.get("emo_pic") or ""),
                "emoPkgId": int(sc.get("EmoPkgID") or sc.get("emo_pkg_id") or 0),
                "pubTime": int(sc.get("PubTime") or sc.get("pub_time") or 0),
                "praiseNum": int(sc.get("PraiseNum") or sc.get("praise_num") or 0),
                "parentId": str(parent.get("CmId") or parent.get("cmid") or ""),
                "parentNick": str(parent.get("Nick") or parent.get("nick") or ""),
            }
        )
    return {
        "id": str(d.get("cmid") or d.get("CmId") or ""),
        "seqNo": str(d.get("seq_no") or d.get("SeqNo") or ""),
        "nick": str(d.get("nick") or d.get("Nick") or ""),
        "encryptUin": str(d.get("encrypt_uin") or d.get("EncryptUin") or ""),
        "content": str(d.get("content") or d.get("Content") or ""),
        "pic": str(d.get("pic") or d.get("Pic") or ""),
        "picSize": str(d.get("pic_size") or d.get("PicSize") or ""),
        "emoPic": str(d.get("emo_pic") or d.get("EmoPic") or ""),
        "emoPkgId": int(d.get("emo_pkg_id") or d.get("EmoPkgID") or 0),
        "pubTime": int(d.get("pub_time") or d.get("PubTime") or 0),
        "praiseNum": int(d.get("praise_num") or d.get("PraiseNum") or 0),
        "replyCnt": int(d.get("reply_cnt") or d.get("ReplyCnt") or 0),
        "isSelf": bool(d.get("is_self") or d.get("IsSelf")),
        "subComments": subs,
    }


def _detect_image_meta(data: bytes) -> tuple[str, str, int, int]:
    """Detect (mime, ext, width, height) from raw image bytes without Pillow."""
    n = len(data)
    if n >= 24 and data[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", data[16:24])
        return "image/png", "png", int(w), int(h)
    if n >= 10 and data[:6] in (b"GIF87a", b"GIF89a"):
        w, h = struct.unpack("<HH", data[6:10])
        return "image/gif", "gif", int(w), int(h)
    if n >= 3 and data[:3] == b"\xff\xd8\xff":
        i = 2
        w = h = 0
        while i + 9 < n:
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                i += 2
                continue
            if i + 4 > n:
                break
            seg_len = struct.unpack(">H", data[i + 2 : i + 4])[0]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                if i + 9 <= n:
                    h, w = struct.unpack(">HH", data[i + 5 : i + 9])
                break
            if seg_len < 2:
                break
            i += 2 + seg_len
        return "image/jpeg", "jpg", int(w), int(h)
    if n >= 30 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        chunk = data[12:16]
        if chunk == b"VP8X" and n >= 30:
            w = 1 + int.from_bytes(data[24:27], "little")
            h = 1 + int.from_bytes(data[27:30], "little")
            return "image/webp", "webp", w, h
        if chunk == b"VP8L" and n >= 25:
            b0, b1, b2, b3 = data[21], data[22], data[23], data[24]
            w = 1 + (((b1 & 0x3F) << 8) | b0)
            h = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))
            return "image/webp", "webp", w, h
        if chunk == b"VP8 " and n >= 30 and data[23:26] == b"\x9d\x01\x2a":
            w = struct.unpack("<H", data[26:28])[0] & 0x3FFF
            h = struct.unpack("<H", data[28:30])[0] & 0x3FFF
            return "image/webp", "webp", int(w), int(h)
        return "image/webp", "webp", 0, 0
    return "", "", 0, 0


def _cos_auth_header(
    method: str,
    url_path: str,
    secret_id: str,
    secret_key: str,
    host: str,
    now_ts: int | None = None,
    expire_sec: int = 600,
) -> str:
    now = int(now_ts or time.time())
    key_time = f"{now - 60};{now + expire_sec}"
    sign_key = hmac.new(secret_key.encode("utf-8"), key_time.encode("utf-8"), hashlib.sha1).hexdigest()
    uri_path = urllib.parse.quote(url_path, safe="/-_.~")
    header_list = "host" if host else ""
    http_headers = f"host={urllib.parse.quote(host.lower(), safe='')}" if host else ""
    http_string = f"{method.lower()}\n{uri_path}\n\n{http_headers}\n"
    sha1_http = hashlib.sha1(http_string.encode("utf-8")).hexdigest()
    string_to_sign = f"sha1\n{key_time}\n{sha1_http}\n"
    signature = hmac.new(sign_key.encode("utf-8"), string_to_sign.encode("utf-8"), hashlib.sha1).hexdigest()
    return (
        f"q-sign-algorithm=sha1&q-ak={secret_id}&q-sign-time={key_time}"
        f"&q-key-time={key_time}&q-header-list={header_list}"
        f"&q-url-param-list=&q-signature={signature}"
    )


def _put_cos_sync(host: str, url_path: str, data: bytes, headers: dict[str, str]) -> tuple[int, str]:
    req = urllib.request.Request(f"https://{host}{url_path}", data=data, method="PUT", headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return int(resp.status), resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        return int(exc.code), exc.read().decode("utf-8", errors="replace")


def _parse_id_value(raw: str) -> int | str:
    s = str(raw).strip()
    return int(s) if s.isdigit() else s


async def _fetch_account_info(client: Client, cred: Credential) -> dict[str, Any]:
    name = ""
    avatar = ""
    if cred.encrypt_uin:
        try:
            hp = await client.user.get_homepage(cred.encrypt_uin, credential=cred)
            base = hp.base_info
            name = str(base.name or "")
            avatar = str(base.avatar or "")
        except Exception:
            pass
    return safe_account(cred, name=name, avatar=avatar)


def error_payload(exc: Exception) -> dict[str, Any]:
    msg = str(exc) or exc.__class__.__name__
    if isinstance(exc, (RatelimitedError, LoginRateLimitError)):
        return {"ok": False, "rateLimited": True, "errorType": exc.__class__.__name__, "error": msg}
    if isinstance(exc, LoginAccountRestrictedError):
        return {"ok": False, "needManual": True, "errorType": exc.__class__.__name__, "error": msg}
    if isinstance(exc, (CredentialExpiredError, CredentialInvalidError, CredentialRefreshError, LoginAuthExpiredError)):
        return {"ok": False, "authExpired": True, "errorType": exc.__class__.__name__, "error": msg}
    if isinstance(exc, (LoginDeviceLimitError, LoginError)):
        return {"ok": False, "errorType": exc.__class__.__name__, "error": msg}
    if isinstance(exc, (CgiApiException, ApiDataError, ApiException)):
        code = getattr(exc, "code", None)
        return {"ok": False, "code": code, "errorType": exc.__class__.__name__, "error": msg}
    if isinstance(exc, (TimeoutNetworkError, NetworkError, HTTPError)):
        return {"ok": False, "networkError": True, "errorType": exc.__class__.__name__, "error": msg}
    return {"ok": False, "errorType": exc.__class__.__name__, "error": msg}


async def cmd_deps(args: argparse.Namespace) -> dict[str, Any]:
    cred_file = Path(args.cred_file)
    cred = load_credential(cred_file)
    cred_info = {
        "present": cred_file.exists(),
        "valid": cred_is_valid(cred),
        "expired": cred_is_expired(cred),
        "musicid": cred.musicid if cred else 0,
        "loginType": cred.login_type if cred else 0,
    }
    verified = None
    if args.verify and cred_is_valid(cred):
        async with Client(credential=cred) as client:
            verified = await _fetch_account_info(client, cred)
    return {
        "ok": True,
        "python": sys.version.split()[0],
        "pythonExe": sys.executable,
        "qqmusicApiVersion": getattr(qqmusic_api, "__version__", "unknown"),
        "credentialFile": str(cred_file),
        "credential": cred_info,
        "verified": verified,
    }


async def cmd_qr_start(args: argparse.Namespace) -> dict[str, Any]:
    qr_type_key = args.type.lower()
    if qr_type_key not in QR_TYPE_MAP:
        return {"ok": False, "error": f"不支持的扫码类型：{args.type}"}
    qr_type = QR_TYPE_MAP[qr_type_key]
    qr_dir = Path(args.qr_dir)
    qr_image = Path(args.qr_image)
    async with Client() as client:
        qr = await client.login.get_qrcode(qr_type)
    qr_id = uuid.uuid4().hex
    b64 = base64.b64encode(qr.data).decode("ascii")
    atomic_write_bytes(qr_image, qr.data)
    session_data = {
        "id": qr_id,
        "qrType": qr_type_key,
        "mimetype": qr.mimetype or "image/png",
        "identifier": qr.identifier,
        "dataB64": b64,
        "imagePath": str(qr_image),
        "createdAt": time.time(),
        "status": "waiting",
        "account": None,
        "error": None,
    }
    atomic_write_json(qr_session_path(qr_dir, qr_id), session_data)
    out: dict[str, Any] = {
        "ok": True,
        "id": qr_id,
        "qrType": qr_type_key,
        "status": "waiting",
        "imagePath": str(qr_image),
    }
    if args.with_data_url:
        out["image"] = f"data:{session_data['mimetype']};base64,{b64}"
    return out


async def cmd_qr_mobile_wait(args: argparse.Namespace) -> dict[str, Any]:
    """Listen on MQTT for MOBILE QR code up to --timeout seconds."""
    qr_dir = Path(args.qr_dir)
    cred_file = Path(args.cred_file)
    sf = qr_session_path(qr_dir, args.id)
    if not sf.exists():
        return {"ok": False, "status": "expired", "error": "二维码会话不存在或已过期，请重新生成。"}
    data = json.loads(sf.read_text(encoding="utf-8"))
    qr = QR(
        data=base64.b64decode(data["dataB64"]),
        qr_type=QRLoginType.MOBILE,
        mimetype=str(data.get("mimetype") or "image/png"),
        identifier=str(data["identifier"]),
    )
    import anyio

    deadline = anyio.current_time() + float(args.timeout or 25)
    last_status = str(data.get("status") or "waiting")
    async with Client() as client:
        async for res in client.login.checking_mobile_qrcode(qr, deadline=deadline):
            if not sf.exists():
                return {"ok": True, "id": args.id, "qrType": "mobile", "status": "cancelled"}
            status = EVENT_STATUS_MAP.get(res.event, "waiting")
            last_status = status
            if status == "success" and res.credential is not None:
                cred = res.credential
                if args.check_musicid and cred.musicid and int(cred.musicid) != int(args.check_musicid):
                    try:
                        sf.unlink()
                    except OSError:
                        pass
                    return {
                        "ok": False,
                        "id": args.id,
                        "qrType": "mobile",
                        "status": "error",
                        "error": f"当前存在待审评论草稿，禁止切换到不同账号（{cred.musicid}）。",
                    }
                save_credential(cred_file, cred)
                account = await _fetch_account_info(client, cred)
                try:
                    sf.unlink()
                except OSError:
                    pass
                return {"ok": True, "id": args.id, "qrType": "mobile", "status": "success", "account": account}
            data["status"] = status
            atomic_write_json(sf, data)
            if status in ("expired", "refused"):
                try:
                    sf.unlink()
                except OSError:
                    pass
                return {"ok": True, "id": args.id, "qrType": "mobile", "status": status}
    return {"ok": True, "id": args.id, "qrType": "mobile", "status": last_status}


async def cmd_qr_mobile_watch(args: argparse.Namespace) -> dict[str, Any]:
    """Run background MQTT listener for MOBILE QR code and persist state into session file."""
    qr_dir = Path(args.qr_dir)
    cred_file = Path(args.cred_file)
    sf = qr_session_path(qr_dir, args.id)
    if not sf.exists():
        return {"ok": False, "status": "expired", "error": "二维码会话不存在"}
    data = json.loads(sf.read_text(encoding="utf-8"))
    qr = QR(
        data=base64.b64decode(data["dataB64"]),
        qr_type=QRLoginType.MOBILE,
        mimetype=str(data.get("mimetype") or "image/png"),
        identifier=str(data["identifier"]),
    )
    import anyio

    deadline = anyio.current_time() + float(args.timeout or 180)
    try:
        async with Client() as client:
            async for res in client.login.checking_mobile_qrcode(qr, deadline=deadline):
                if not sf.exists():
                    return {"ok": True, "id": args.id, "qrType": "mobile", "status": "cancelled"}
                status = EVENT_STATUS_MAP.get(res.event, "waiting")
                if status == "success" and res.credential is not None:
                    cred = res.credential
                    if args.check_musicid and cred.musicid and int(cred.musicid) != int(args.check_musicid):
                        data["status"] = "error"
                        data["error"] = f"当前存在待审评论草稿，禁止切换到不同账号（{cred.musicid}）。"
                        atomic_write_json(sf, data)
                        return {"ok": False, "status": "error", "error": data["error"]}
                    save_credential(cred_file, cred)
                    account = await _fetch_account_info(client, cred)
                    data["status"] = "success"
                    data["account"] = account
                    atomic_write_json(sf, data)
                    return {"ok": True, "id": args.id, "qrType": "mobile", "status": "success", "account": account}
                data["status"] = status
                atomic_write_json(sf, data)
                if status in ("expired", "refused"):
                    return {"ok": True, "id": args.id, "qrType": "mobile", "status": status}
    except Exception as exc:
        if sf.exists():
            info = error_payload(exc)
            data["status"] = "error"
            data["error"] = info.get("error")
            atomic_write_json(sf, data)
        return error_payload(exc)
    if sf.exists():
        data["status"] = "expired"
        atomic_write_json(sf, data)
    return {"ok": True, "id": args.id, "qrType": "mobile", "status": "expired"}


async def cmd_qr_poll(args: argparse.Namespace) -> dict[str, Any]:
    qr_dir = Path(args.qr_dir)
    cred_file = Path(args.cred_file)
    sf = qr_session_path(qr_dir, args.id)
    if not sf.exists():
        return {"ok": False, "status": "expired", "error": "二维码会话不存在或已过期，请重新生成。"}
    data = json.loads(sf.read_text(encoding="utf-8"))
    qr_type_key = str(data.get("qrType") or "qq")

    if qr_type_key == "mobile":
        return await cmd_qr_mobile_wait(args)

    if time.time() - float(data.get("createdAt") or 0) > 210:
        try:
            sf.unlink()
        except OSError:
            pass
        return {"ok": True, "id": args.id, "qrType": qr_type_key, "status": "expired"}

    qr = QR(
        data=base64.b64decode(data["dataB64"]),
        qr_type=QR_TYPE_MAP[qr_type_key],
        mimetype=str(data.get("mimetype") or "image/png"),
        identifier=str(data["identifier"]),
    )
    async with Client() as client:
        res = await client.login.check_qrcode(qr)
        status = EVENT_STATUS_MAP.get(res.event, "waiting")
        if status == "success" and res.credential is not None:
            cred = res.credential
            if args.check_musicid and cred.musicid and int(cred.musicid) != int(args.check_musicid):
                try:
                    sf.unlink()
                except OSError:
                    pass
                return {
                    "ok": False,
                    "status": "error",
                    "error": f"当前存在待审评论草稿，禁止切换到不同账号（待审原账号与本次扫码账号 {cred.musicid} 不一致）。",
                }
            save_credential(cred_file, cred)
            account = await _fetch_account_info(client, cred)
            try:
                sf.unlink()
            except OSError:
                pass
            return {
                "ok": True,
                "id": args.id,
                "qrType": qr_type_key,
                "status": "success",
                "account": account,
            }
        if status in ("expired", "refused"):
            try:
                sf.unlink()
            except OSError:
                pass
        return {"ok": True, "id": args.id, "qrType": qr_type_key, "status": status}


async def cmd_qr_cancel(args: argparse.Namespace) -> dict[str, Any]:
    sf = qr_session_path(Path(args.qr_dir), args.id)
    if sf.exists():
        try:
            sf.unlink()
        except OSError:
            pass
    return {"ok": True, "status": "cancelled"}


async def cmd_user_info(args: argparse.Namespace) -> dict[str, Any]:
    euin = str(args.euin or "").strip()
    if not euin:
        return {"ok": False, "error": "请提供有效的 --euin"}
    cred = load_credential(Path(args.cred_file))
    async with Client(credential=cred or Credential()) as client:
        hp = await client.user.get_homepage(euin, credential=cred)
        base = hp.base_info
        return {
            "ok": True,
            "user": {
                "encryptUin": str(base.encrypted_uin or euin),
                "name": str(base.name or ""),
                "avatar": str(base.avatar or ""),
                "userType": int(base.user_type or 0),
            },
        }


async def cmd_user_albums(args: argparse.Namespace) -> dict[str, Any]:
    euin = str(args.euin or "").strip()
    if not euin:
        return {"ok": False, "error": "请提供有效的 --euin"}
    cred = load_credential(Path(args.cred_file))
    if not cred_is_valid(cred):
        return {"ok": False, "authExpired": True, "error": "尚未登录 QQ 音乐，无法读取用户收藏专辑。"}
    page = max(1, int(args.page or 1))
    num = max(1, min(50, int(args.num or 30)))
    async with Client(credential=cred) as client:
        resp = await client.user.get_fav_album(euin, page=page, num=num, credential=cred)
        raw_albums = getattr(resp, "albums", []) or []
        albums: list[dict[str, Any]] = []
        for a in raw_albums:
            mid = str(getattr(a, "mid", "") or "")
            singers = [str(getattr(s, "name", "") or "") for s in (getattr(a, "singers", []) or []) if getattr(s, "name", "")]
            albums.append(
                {
                    "id": int(getattr(a, "id", 0) or 0),
                    "mid": mid,
                    "name": str(getattr(a, "name", "") or getattr(a, "title", "") or ""),
                    "singer": " / ".join(singers),
                    "songNum": int(getattr(a, "songnum", 0) or 0),
                    "h5Url": _h5_url("album", mid),
                }
            )
        total = int(getattr(resp, "total", len(albums)) or len(albums))
        return {
            "ok": True,
            "encryptUin": euin,
            "page": page,
            "total": total,
            "albums": albums,
        }


async def cmd_whoami(args: argparse.Namespace) -> dict[str, Any]:
    cred_file = Path(args.cred_file)
    cred = load_credential(cred_file)
    if not cred_is_valid(cred):
        return {"ok": False, "authExpired": True, "error": "尚未登录 QQ 音乐，请先运行 login start 扫码登录。"}
    async with Client(credential=cred) as client:
        expired = await client.login.check_expired(cred)
        if expired and args.refresh:
            cred = await client.login.refresh_credential(cred)
            save_credential(cred_file, cred)
            expired = False
        if expired:
            return {"ok": False, "authExpired": True, "error": "QQ 音乐登录态已过期，请重新扫码登录。"}
        account = await _fetch_account_info(client, cred)
        return {"ok": True, "account": account}


async def cmd_search(args: argparse.Namespace) -> dict[str, Any]:
    st_key = args.type.lower()
    if st_key not in SEARCH_TYPE_MAP:
        return {"ok": False, "error": f"不支持的搜索类型：{args.type}"}
    cred = load_credential(Path(args.cred_file))
    async with Client(credential=cred or Credential()) as client:
        resp = await client.search.search_by_type(
            args.keyword,
            search_type=SEARCH_TYPE_MAP[st_key],
            num=max(1, min(30, args.num)),
            page=max(1, args.page),
            highlight=False,
        )
        items: list[dict[str, Any]] = []
        if st_key == "song":
            items = [_normalize_song(s) for s in resp.song]
        elif st_key == "album":
            items = [_normalize_album_search(a) for a in resp.album]
        elif st_key in ("songlist", "playlist"):
            items = [_normalize_songlist_search(p) for p in resp.songlist]
        elif st_key == "singer":
            items = [_normalize_singer_search(sg) for sg in resp.singer]
        else:
            raw = resp.model_dump()
            items = raw.get(st_key, [])[: args.num]
        return {
            "ok": True,
            "type": st_key,
            "keyword": args.keyword,
            "total": int(resp.total_num or len(items)),
            "items": items,
        }


async def cmd_album_detail(args: argparse.Namespace) -> dict[str, Any]:
    cred = load_credential(Path(args.cred_file))
    val = _parse_id_value(args.id)
    async with Client(credential=cred or Credential()) as client:
        det = await client.album.get_detail(val)
        songs_resp = await client.album.get_song(val, num=max(1, min(50, args.songs)), page=1)
        alb = det.album
        return {
            "ok": True,
            "album": {
                "id": int(alb.id),
                "mid": str(alb.mid),
                "name": str(alb.name or alb.title),
                "subtitle": str(alb.subtitle or ""),
                "singer": _singers_text(det.singers),
                "company": str(getattr(det.company, "name", "") or ""),
                "genre": str(alb.genre or ""),
                "language": str(alb.language or ""),
                "publicTime": str(alb.time_public or ""),
                "desc": str(alb.desc or "")[:1200],
                "h5Url": _h5_url("album", alb.mid),
            },
            "totalSongs": int(songs_resp.total_num),
            "songs": [_normalize_song(s) for s in songs_resp.song_list],
        }


async def cmd_song_detail(args: argparse.Namespace) -> dict[str, Any]:
    cred = load_credential(Path(args.cred_file))
    val = _parse_id_value(args.id)
    async with Client(credential=cred or Credential()) as client:
        det = await client.song.get_detail(val)
        song = _normalize_song(det.track)
        lyric_text = ""
        trans_text = ""
        if not args.no_lyric:
            try:
                lyr = await client.lyric.get_lyric(song["mid"] or song["id"], trans=True)
                lyric_text = str(lyr.lyric or "")[:2500]
                trans_text = str(lyr.trans or "")[:1500]
            except Exception:
                pass

        def _join_content(items: Any) -> str:
            return " / ".join(str(getattr(i, "value", "") or "") for i in (items or []) if getattr(i, "value", ""))

        return {
            "ok": True,
            "song": {
                **song,
                "genre": _join_content(det.genre),
                "language": _join_content(det.lan),
                "company": _join_content(det.company),
                "intro": _join_content(det.intro)[:600],
            },
            "lyric": lyric_text,
            "trans": trans_text,
        }


async def cmd_recommend(args: argparse.Namespace) -> dict[str, Any]:
    cred = load_credential(Path(args.cred_file))
    kind = args.kind.lower()
    async with Client(credential=cred or Credential()) as client:
        if kind == "guess":
            resp = await client.recommend.get_guess_recommend(credential=cred)
            return {"ok": True, "kind": kind, "items": [_normalize_song(s) for s in resp.songs[: args.num]]}
        if kind == "radar":
            resp = await client.recommend.get_radar_recommend(page=1)
            return {"ok": True, "kind": kind, "items": [_normalize_song(s) for s in resp.songs[: args.num]]}
        if kind == "newsong":
            resp = await client.recommend.get_recommend_newsong()
            return {"ok": True, "kind": kind, "items": [_normalize_song(s) for s in resp.songs[: args.num]]}
        if kind == "songlist":
            resp = await client.recommend.get_recommend_songlist(page=1, num=max(1, min(30, args.num)))
            return {"ok": True, "kind": kind, "items": [_normalize_songlist_search(p) for p in resp.songlists]}
        if kind == "home":
            resp = await client.recommend.get_home_feed(page=1)
            shelves = [
                {"id": sh.id, "title": sh.title_content or sh.title_template, "niches": sh.niches[:6]}
                for sh in resp.shelves[:8]
            ]
            return {"ok": True, "kind": kind, "prompt": resp.prompt, "shelves": shelves}
        return {"ok": False, "error": f"不支持的推荐类型：{kind}"}


async def cmd_taste(args: argparse.Namespace) -> dict[str, Any]:
    cred = load_credential(Path(args.cred_file))
    if not cred_is_valid(cred):
        return {"ok": False, "authExpired": True, "error": "尚未登录 QQ 音乐，无法读取个人口味。"}
    if not cred.encrypt_uin:
        return {"ok": False, "error": "当前凭据缺少 encrypt_uin，请重新扫码登录。"}
    async with Client(credential=cred) as client:
        out: dict[str, Any] = {"ok": True, "account": await _fetch_account_info(client, cred)}
        try:
            gene = await client.user.get_music_gene(cred.encrypt_uin, credential=cred)
            out["musicGene"] = gene.model_dump()
        except Exception as e:
            out["musicGeneError"] = str(e)
        try:
            fav_songs = await client.user.get_fav_song(cred.encrypt_uin, page=1, num=args.num, credential=cred)
            out["favSongs"] = [_normalize_song(s) for s in getattr(fav_songs, "songlist", []) or []]
        except Exception as e:
            out["favSongsError"] = str(e)
        try:
            fav_albums = await client.user.get_fav_album(cred.encrypt_uin, page=1, num=args.num, credential=cred)
            out["favAlbums"] = [a.model_dump() for a in getattr(fav_albums, "albums", []) or []]
        except Exception as e:
            out["favAlbumsError"] = str(e)
        return out


async def cmd_comments(args: argparse.Namespace) -> dict[str, Any]:
    bt_key = args.biz_type.lower()
    if bt_key not in BIZ_TYPE_MAP:
        return {"ok": False, "error": f"不支持的评论目标类型：{args.biz_type}"}
    biz_type = BIZ_TYPE_MAP[bt_key]
    cred = load_credential(Path(args.cred_file))
    async with Client(credential=cred or Credential()) as client:
        kind = args.kind.lower()
        req_base: dict[str, Any] = {
            "BizType": int(biz_type),
            "BizId": str(args.biz_id),
            "LastCommentSeqNo": "",
            "PageSize": int(args.num),
            "PageNum": max(0, int(args.page) - 1),
            "PicEnable": 1,
        }
        if kind == "new":
            method = "GetNewCommentList"
            req_base.update({"HashTagID": "", "SelfSeeEnable": 1, "AudioEnable": 1})
        elif kind == "recommend":
            method = "GetRecCommentList"
            req_base.update({"HotType": 1, "WithAirborne": 0})
        else:
            method = "GetHotCommentList"
            req_base.update({"HotType": 1, "WithAirborne": 0})
        raw = await client.comment._build_cgi("music.globalComment.CommentRead", method, req_base, credential=cred)
        cl = (raw.get("CommentList") or {}) if isinstance(raw, dict) else {}
        comments_raw = cl.get("Comments") or []
        return {
            "ok": True,
            "bizType": bt_key,
            "bizId": args.biz_id,
            "kind": kind,
            "total": int(raw.get("TotalCmNum") or cl.get("Total") or len(comments_raw)),
            "hasMore": bool(cl.get("HasMore") or raw.get("HasMore")),
            "comments": [_normalize_comment(c) for c in comments_raw if isinstance(c, dict)],
        }


async def cmd_upload_comment_image(args: argparse.Namespace) -> dict[str, Any]:
    fp = Path(args.file)
    if not fp.is_file():
        return {"ok": False, "error": f"图片文件不存在：{fp}"}
    data = fp.read_bytes()
    if len(data) == 0:
        return {"ok": False, "error": "图片文件为空"}
    if len(data) > 5 * 1024 * 1024:
        return {"ok": False, "error": "图片大小超过 5 MB 上限"}
    mime, ext, width, height = _detect_image_meta(data)
    if not mime:
        return {"ok": False, "error": "不支持的图片格式，请使用 PNG / JPG / GIF / WebP"}
    sha1 = hashlib.sha1(data).hexdigest()
    upload_name = fp.name if fp.suffix.lower() in (".png", ".jpg", ".jpeg", ".gif", ".webp") else f"{sha1}.{ext}"
    cred = load_credential(Path(args.cred_file))
    if not cred_is_valid(cred):
        return {"ok": False, "authExpired": True, "error": "尚未登录 QQ 音乐，无法上传评论图片。"}
    async with Client(credential=cred) as client:
        init_res = await client.helper._build_cgi(
            "music.filesys.FileSystem",
            "InitUpload",
            {"BusID": "comment", "Files": [{"FileSha1": sha1, "FileName": upload_name, "FileSize": len(data)}]},
            preserve_bool=False,
            sign=True,
            require_login=True,
            credential=cred,
        )
        auth = init_res.get("AuthInfo") or {}
        files = init_res.get("Files") or []
        if not files:
            return {"ok": False, "error": "InitUpload 未返回上传目标"}
        finfo = files[0]
        obj_key = str(finfo.get("ObjectKey") or "")
        buckets = finfo.get("Buckets") or []
        if not obj_key or not buckets:
            return {"ok": False, "error": "InitUpload 返回的存储桶信息不完整"}
        target = buckets[0]
        bucket_info = target.get("Bucket") or {}
        bname = str(bucket_info.get("Name") or "")
        region = str(bucket_info.get("Region") or "")
        upload_status = int(target.get("UploadStatus") or 0)
        if upload_status != 1:
            host = f"{bname}.cos.accelerate.myqcloud.com" if region == "accelerate" else f"{bname}.cos.{region}.myqcloud.com"
            url_path = "/" + obj_key.lstrip("/")
            auth_hdr = _cos_auth_header("PUT", url_path, str(auth["SecretID"]), str(auth["SecretKey"]), host=host)
            status, body = await asyncio.to_thread(
                _put_cos_sync,
                host,
                url_path,
                data,
                {
                    "Host": host,
                    "Authorization": auth_hdr,
                    "x-cos-security-token": str(auth["Token"]),
                    "x-cos-storage-class": "STANDARD",
                    "Content-Type": mime,
                },
            )
            if status >= 300:
                return {"ok": False, "error": f"COS 图片上传失败（HTTP {status}）：{body[:200]}"}
        fin_res = await client.helper._build_cgi(
            "music.filesys.FileSystem",
            "FinishUpload",
            {"BusID": "comment", "Results": [{"Storage": {"Bucket": {"Name": bname, "Region": region}, "ObjectKey": obj_key}, "UploadResult": 0}]},
            preserve_bool=False,
            sign=True,
            require_login=True,
            credential=cred,
        )
        objs = fin_res.get("Objects") or []
        if not objs:
            return {"ok": False, "error": "FinishUpload 未返回图片 URL"}
        url_info = objs[0].get("Url") or {}
        cdn_url = str(url_info.get("CDNURL") or url_info.get("URL") or "")
        if not cdn_url:
            return {"ok": False, "error": "FinishUpload 返回的 CDN URL 为空"}
        pic_size = f"{width}x{height}" if width > 0 and height > 0 else ""
        return {
            "ok": True,
            "url": str(url_info.get("URL") or cdn_url),
            "cdnUrl": cdn_url,
            "width": width,
            "height": height,
            "picSize": pic_size,
            "sha1": sha1,
            "sizeBytes": len(data),
            "mime": mime,
        }


async def cmd_comment_post(args: argparse.Namespace) -> dict[str, Any]:
    bt_key = args.biz_type.lower()
    if bt_key not in BIZ_TYPE_MAP:
        return {"ok": False, "error": f"不支持的评论目标类型：{args.biz_type}"}
    content = args.content.strip()
    pic_url = str(args.pic_url or "").strip()
    pic_size = str(args.pic_size or "").strip()
    if not content and not pic_url:
        return {"ok": False, "error": "评论内容与图片不能同时为空"}
    at_list: list[dict[str, Any]] = []
    if args.at_list:
        try:
            raw_at = json.loads(args.at_list)
            if not isinstance(raw_at, list):
                raise ValueError("at-list 必须是 JSON 数组")
            for item in raw_at:
                if not isinstance(item, dict):
                    raise ValueError("at-list 元素必须是对象")
                at_list.append(
                    {
                        "T": int(item.get("T", 0)),
                        "S": int(item["S"]),
                        "E": int(item["E"]),
                        "ID": str(item["ID"]),
                    }
                )
        except Exception as exc:
            return {"ok": False, "error": f"Invalid --at-list JSON: {exc}"}
    cred = load_credential(Path(args.cred_file))
    if not cred_is_valid(cred):
        return {"ok": False, "authExpired": True, "error": "尚未登录 QQ 音乐，无法发表评论。"}
    req_data: dict[str, Any] = {
        "Content": content,
        "BizType": int(BIZ_TYPE_MAP[bt_key]),
        "BizId": str(args.biz_id),
    }
    if args.reply_id:
        req_data["RepliedCmId"] = args.reply_id
    if at_list:
        req_data["AtList"] = at_list
    if pic_url:
        req_data["Pic"] = pic_url
        if pic_size:
            req_data["PicSize"] = pic_size
    async with Client(credential=cred) as client:
        try:
            resp = await client.comment._build_cgi(
                "music.globalComment.CommentWriteServer",
                "AddComment",
                req_data,
                response_model=AddCommentResponse,
                require_login=True,
                credential=cred,
            )
        except CgiApiException as exc:
            code = int(getattr(exc, "code", 0) or 0)
            data = getattr(exc, "data", None)
            msg = str(data.get("Msg") or "") if isinstance(data, dict) else ""
            dlg = data.get("Dlg") if isinstance(data, dict) else None
            hint = str(dlg.get("Txt") or "") if isinstance(dlg, dict) else ""
            no_img_perm = code == 20013 or "无图片权限" in msg or "评论带图" in hint
            return {
                "ok": False,
                "code": code,
                "noImagePermission": no_img_perm,
                "msg": msg or f"发表评论失败（code={code}）",
                "error": f"{msg}：{hint}" if (msg and hint) else (msg or str(exc)),
                "hint": hint or None,
            }
        if resp.verify_url:
            return {
                "ok": False,
                "needManual": True,
                "rateLimited": False,
                "code": int(resp.subcode),
                "verifyUrl": str(resp.verify_url),
                "msg": str(resp.msg or "平台要求安全验证，已停止自动操作，请在客户端或浏览器人工处理。"),
            }
        if int(resp.subcode) == 0:
            return {
                "ok": True,
                "cmId": str(resp.id or ""),
                "parentId": str(resp.parent or ""),
                "floor": int(resp.floor or 0),
                "atList": at_list,
                "picUrl": pic_url or None,
                "picSize": pic_size or None,
                "msg": str(resp.msg or "ok"),
            }
        return {
            "ok": False,
            "code": int(resp.subcode),
            "msg": str(resp.msg or f"发表评论失败（subcode={resp.subcode}）"),
        }


async def cmd_comment_delete(args: argparse.Namespace) -> dict[str, Any]:
    cm_id = str(args.cm_id or "").strip()
    if not cm_id:
        return {"ok": False, "error": "请提供 --cm-id"}
    cred = load_credential(Path(args.cred_file))
    if not cred_is_valid(cred):
        return {"ok": False, "authExpired": True, "error": "尚未登录 QQ 音乐，无法删除评论。"}
    async with Client(credential=cred) as client:
        deleted = await client.comment.delete_comment(cm_id, credential=cred)
    return {"ok": bool(deleted), "cmId": cm_id}


_DIGGER_JUNK_RE = re.compile(
    r"(dj版?|广场舞|串烧|热歌合集|网络热歌|车载(?:音乐|低音炮)?|翻唱合集|抖音(?:最火|热歌)?|伴奏版?|ktv|铃声|助眠白噪音|精选拼盘|remix\s*合集)",
    re.IGNORECASE,
)
_DIGGER_VA_RE = re.compile(r"^(various artists|群星|华语群星|欧美群星|网络歌手)$", re.IGNORECASE)
_FATAL_ERRORS = (
    RatelimitedError,
    LoginRateLimitError,
    LoginAccountRestrictedError,
    CredentialExpiredError,
    CredentialInvalidError,
    CredentialRefreshError,
    LoginAuthExpiredError,
)


def _normalize_brief_album(alb: Any, fallback_singer: str = "") -> dict[str, Any]:
    d = alb.model_dump() if hasattr(alb, "model_dump") else (alb if isinstance(alb, dict) else {})
    mid = str(d.get("mid") or "")
    singer = str(d.get("singer_name") or "") or _singers_text(d.get("singer_list") or d.get("singer")) or fallback_singer
    return {
        "kind": "album",
        "id": int(d.get("id") or 0),
        "mid": mid,
        "name": str(d.get("name") or d.get("title") or ""),
        "subtitle": str(d.get("subtitle") or ""),
        "singer": singer,
        "publicTime": str(d.get("time_public") or ""),
        "totalSongs": int(d.get("total_num") or 0),
        "description": str(d.get("description") or d.get("description2") or "")[:300],
        "h5Url": _h5_url("album", mid),
    }


async def cmd_singer_similar(args: argparse.Namespace) -> dict[str, Any]:
    cred = load_credential(Path(args.cred_file))
    mid = str(args.mid or "").strip()
    seed_name = str(args.keyword or "").strip()
    async with Client(credential=cred or Credential()) as client:
        if not mid:
            if not seed_name:
                return {"ok": False, "error": "请提供 --mid 或 --keyword 歌手名"}
            resp = await client.search.search_by_type(seed_name, search_type=SearchType.SINGER, num=3, page=1, highlight=False)
            if not resp.singer:
                return {"ok": False, "error": f"未找到歌手：{seed_name}"}
            first = _normalize_singer_search(resp.singer[0])
            mid = first["mid"]
            seed_name = first["name"]
        sim_resp = await client.singer.get_similar(mid, number=max(1, min(20, args.num)))
        singers = [
            {
                "id": int(getattr(sg, "id", 0) or 0),
                "mid": str(getattr(sg, "mid", "") or ""),
                "name": str(getattr(sg, "name", None) or getattr(sg, "title", "") or ""),
                "h5Url": _h5_url("singer", str(getattr(sg, "mid", "") or "")),
            }
            for sg in (sim_resp.singerlist or [])
            if getattr(sg, "mid", "")
        ]
        return {"ok": True, "seed": {"mid": mid, "name": seed_name}, "items": singers}


async def cmd_singer_albums(args: argparse.Namespace) -> dict[str, Any]:
    mid = str(args.mid or "").strip()
    if not mid:
        return {"ok": False, "error": "请提供歌手 --mid"}
    filt_map = {
        "studio": AlbumFilterType.STUDIO,
        "live": AlbumFilterType.LIVE,
        "ep": AlbumFilterType.EP,
    }
    filt = filt_map.get(str(args.filter or "all").lower())
    cred = load_credential(Path(args.cred_file))
    async with Client(credential=cred or Credential()) as client:
        resp = await client.singer.get_album_list(
            mid,
            num=max(1, min(30, args.num)),
            page=max(1, args.page),
            order=OrderType.HOT,
            filter_type=filt,
        )
        items = [_normalize_brief_album(a) for a in (resp.album_list or [])]
        return {"ok": True, "singerMid": mid, "total": int(resp.total or len(items)), "items": items}


async def cmd_digger_scan(args: argparse.Namespace) -> dict[str, Any]:
    seeds = [s.strip() for s in str(args.seeds or "").split(",") if s.strip()][:4]
    artist_seeds = [s.strip() for s in str(args.artists or "").split(",") if s.strip()][:2]
    if not seeds and not artist_seeds:
        seeds = ["Post-Rock", "Shoegaze"]

    exclude_ids = {int(x) for x in str(args.exclude_ids or "").split(",") if x.strip().isdigit()}
    limit = max(2, min(10, int(args.limit or 6)))
    deep_page = max(1, min(10, int(args.page or 2)))
    min_cm = max(0, int(args.min_comments or 3))
    max_cm = max(10, int(args.max_comments or 800))
    min_tracks = max(1, int(args.min_tracks or 4))

    cred = load_credential(Path(args.cred_file))
    raw_pool: list[dict[str, Any]] = []
    similar_artists_used: list[str] = []
    searched_seeds: list[str] = []

    async with Client(credential=cred or Credential()) as client:
        # 1) Branch A: Expand from 1st seed artist via get_similar -> up to 2 similar indie artists
        for artist_kw in artist_seeds[:1]:
            try:
                sr = await client.search.search_by_type(artist_kw, search_type=SearchType.SINGER, num=2, page=1, highlight=False)
                if not sr.singer:
                    continue
                seed_sg = _normalize_singer_search(sr.singer[0])
                if not seed_sg["mid"]:
                    continue
                sim = await client.singer.get_similar(seed_sg["mid"], number=5)
                for sg in (sim.singerlist or [])[:2]:
                    sg_mid = str(getattr(sg, "mid", "") or "")
                    sg_name = str(getattr(sg, "name", None) or getattr(sg, "title", "") or "")
                    if not sg_mid or sg_mid == seed_sg["mid"]:
                        continue
                    similar_artists_used.append(sg_name or sg_mid)
                    al_resp = await client.singer.get_album_list(sg_mid, num=6, page=1, order=OrderType.HOT, filter_type=AlbumFilterType.STUDIO)
                    briefs = al_resp.album_list or []
                    if not briefs:
                        al_resp = await client.singer.get_album_list(sg_mid, num=6, page=1, order=OrderType.HOT)
                        briefs = al_resp.album_list or []
                    for ab in briefs[:4]:
                        item = _normalize_brief_album(ab, fallback_singer=sg_name)
                        item["source"] = "similar_artist"
                        item["seedRef"] = f"{artist_kw}->{sg_name}"
                        raw_pool.append(item)
                    await asyncio.sleep(0.08)
            except _FATAL_ERRORS:
                raise
            except Exception:
                continue

        # 2) Branch B: Curated niche songlist crate-digging (1 playlist per seed -> rich real albums)
        for seed in seeds[:2]:
            searched_seeds.append(seed)
            try:
                ps = await client.search.search_by_type(seed, search_type=SearchType.SONGLIST, num=8, page=1, highlight=False)
                pls = [
                    _normalize_songlist_search(p)
                    for p in (ps.songlist or [])
                    if int(getattr(p, "songnum", 0) or 0) >= 8
                ]
                pls.sort(key=lambda p: (0 if 500 <= p.get("listenNum", 0) <= 800000 else 1, -p.get("songNum", 0)))
                for pl in pls[:1]:
                    pid = int(pl.get("id") or 0)
                    if pid <= 0:
                        continue
                    pl_title = re.sub(r"</?em>", "", str(pl.get("name") or "")).strip()
                    det_pl = await client.songlist.get_detail(pid)
                    pl_albums_seen: set[int] = set()
                    for tr in (det_pl.songs or []):
                        al = getattr(tr, "album", None)
                        aid = int(getattr(al, "id", 0) or 0) if al else 0
                        amid = str(getattr(al, "mid", "") or "") if al else ""
                        aname = str(getattr(al, "name", None) or getattr(al, "title", "") or "") if al else ""
                        if aid <= 0 or not aname or aid in pl_albums_seen:
                            continue
                        pl_albums_seen.add(aid)
                        singer_txt = _singers_text(getattr(tr, "singer", None))
                        raw_pool.append({
                            "kind": "album",
                            "id": aid,
                            "mid": amid,
                            "name": aname,
                            "subtitle": "",
                            "singer": singer_txt,
                            "publicTime": str(getattr(tr, "time_public", "") or ""),
                            "description": f"出自冷门歌单《{pl_title}》" if pl_title else "",
                            "h5Url": _h5_url("album", amid),
                            "source": "curated_songlist",
                            "seedRef": f"{seed}·歌单《{pl_title[:24]}》" if pl_title else seed,
                        })
                        if len(pl_albums_seen) >= 10:
                            break
                    await asyncio.sleep(0.08)
            except _FATAL_ERRORS:
                raise
            except Exception:
                continue

        # 3) Branch C: Only fall back to deep-page album search if Branches A+B gathered fewer than 10 candidates
        if len(raw_pool) < 10:
            for seed in seeds[:2]:
                try:
                    sr = await client.search.search_by_type(seed, search_type=SearchType.ALBUM, num=10, page=deep_page, highlight=False)
                    for ab in list(sr.album or [])[:8]:
                        item = _normalize_album_search(ab)
                        item["source"] = "deep_page"
                        item["seedRef"] = seed
                        raw_pool.append(item)
                    await asyncio.sleep(0.08)
                except _FATAL_ERRORS:
                    raise
                except Exception:
                    continue

        # Deduplicate and cheap pre-filter before enrichment calls
        seen_ids: set[str] = set()
        shortlist: list[dict[str, Any]] = []
        pre_skipped_junk = 0
        for item in raw_pool:
            aid = int(item.get("id") or 0)
            amid = str(item.get("mid") or "").strip().lower()
            key = amid or (str(aid) if aid else "")
            if not key or key in seen_ids:
                continue
            seen_ids.add(key)
            if aid and aid in exclude_ids:
                pre_skipped_junk += 1
                continue
            singer_txt = str(item.get("singer") or "").strip()
            hay = " ".join(str(item.get(k) or "") for k in ("name", "subtitle", "description"))
            if _DIGGER_VA_RE.match(singer_txt) or _DIGGER_JUNK_RE.search(hay):
                pre_skipped_junk += 1
                continue
            pre_tracks = int(item.get("totalSongs") or 0)
            if pre_tracks > 0 and pre_tracks < min_tracks:
                pre_skipped_junk += 1
                continue
            shortlist.append(item)

        # Interleave similar_artist, curated_songlist & deep_page so high-yield indie sources lead
        by_sim = [x for x in shortlist if x.get("source") == "similar_artist"]
        by_pl = [x for x in shortlist if x.get("source") == "curated_songlist"]
        by_deep = [x for x in shortlist if x.get("source") not in ("similar_artist", "curated_songlist")]
        ordered: list[dict[str, Any]] = []
        for idx in range(max(len(by_sim), len(by_pl), len(by_deep))):
            if idx < len(by_sim):
                ordered.append(by_sim[idx])
            if idx < len(by_pl):
                ordered.append(by_pl[idx])
            if idx < len(by_deep):
                ordered.append(by_deep[idx])

        # 4) Quantitative niche & quality check (bounded pool for fast response)
        candidates: list[dict[str, Any]] = []
        inspect_pool = list(ordered[: max(limit * 2, 12)])
        stats = {"tooMainstream": 0, "tooFewComments": 0, "tooFewTracks": 0, "preSkipped": pre_skipped_junk}

        async def _inspect_batch(batch: list[dict[str, Any]]) -> None:
            for item in batch:
                if len(candidates) >= limit:
                    break
                aid = int(item.get("id") or 0)
                if aid <= 0:
                    continue
                try:
                    cnt_resp = await client.comment.get_comment_count(biz_id=aid, biz_type=CommentBizType.ALBUM)
                    cm_count = int(getattr(cnt_resp, "count", 0) or 0)
                    if cm_count > max_cm:
                        stats["tooMainstream"] += 1
                        continue
                    if cm_count < min_cm:
                        stats["tooFewComments"] += 1
                        continue

                    det = await client.album.get_detail(aid)
                    songs_resp = await client.album.get_song(aid, num=20, page=1)
                    total_songs = int(getattr(songs_resp, "total_num", 0) or len(getattr(songs_resp, "song_list", []) or []))
                    if total_songs < min_tracks:
                        stats["tooFewTracks"] += 1
                        continue

                    alb = det.album
                    hot_sample: list[dict[str, Any]] = []
                    max_praise = 0
                    try:
                        hresp = await client.comment.get_hot_comments(biz_id=aid, page_num=1, page_size=3, biz_type=CommentBizType.ALBUM)
                        hot_sample = [_normalize_comment(c) for c in (hresp.comments or [])[:3]]
                        max_praise = max((int(c.get("praiseNum") or 0) for c in hot_sample), default=0)
                    except Exception:
                        pass

                    candidates.append({
                        **item,
                        "id": int(alb.id or aid),
                        "mid": str(alb.mid or item.get("mid") or ""),
                        "name": str(alb.name or alb.title or item.get("name") or ""),
                        "subtitle": str(alb.subtitle or item.get("subtitle") or ""),
                        "singer": _singers_text(det.singers) or item.get("singer") or "",
                        "company": str(getattr(det.company, "name", "") or ""),
                        "genre": str(alb.genre or ""),
                        "language": str(alb.language or ""),
                        "publicTime": str(alb.time_public or item.get("publicTime") or ""),
                        "desc": str(alb.desc or "")[:800],
                        "totalSongs": total_songs,
                        "commentCount": cm_count,
                        "hotCommentMaxPraise": max_praise,
                        "hotCommentsSample": hot_sample,
                        "tracksPreview": [str(getattr(s, "name", None) or getattr(s, "title", "") or "") for s in (songs_resp.song_list or [])[:8]],
                        "h5Url": _h5_url("album", str(alb.mid or item.get("mid") or "")),
                    })
                    await asyncio.sleep(0.15)
                except _FATAL_ERRORS:
                    raise
                except Exception:
                    continue

        await _inspect_batch(inspect_pool)

        # If deep page returned too few active albums (common for narrow tags like "Slowcore"), check page 1 tail (skipping top 3 hits)
        if not candidates and deep_page > 1 and seeds:
            fallback_batch: list[dict[str, Any]] = []
            for seed in seeds[:2]:
                try:
                    sr1 = await client.search.search_by_type(seed, search_type=SearchType.ALBUM, num=15, page=1, highlight=False)
                    for ab in list(sr1.album or [])[3:]:
                        item = _normalize_album_search(ab)
                        amid = str(item.get("mid") or "").strip().lower()
                        aid = int(item.get("id") or 0)
                        key = amid or (str(aid) if aid else "")
                        if not key or key in seen_ids or (aid and aid in exclude_ids):
                            continue
                        seen_ids.add(key)
                        singer_txt = str(item.get("singer") or "").strip()
                        hay = " ".join(str(item.get(k) or "") for k in ("name", "subtitle", "description"))
                        if _DIGGER_VA_RE.match(singer_txt) or _DIGGER_JUNK_RE.search(hay):
                            continue
                        item["source"] = "deep_page"
                        item["seedRef"] = seed
                        fallback_batch.append(item)
                except _FATAL_ERRORS:
                    raise
                except Exception:
                    continue
            if fallback_batch:
                inspect_pool.extend(fallback_batch[:limit])
                await _inspect_batch(fallback_batch[:limit])

        return {
            "ok": True,
            "mode": "digger",
            "searchedSeeds": searched_seeds,
            "similarArtistsUsed": list(dict.fromkeys(similar_artists_used)),
            "scannedCount": len(inspect_pool),
            "filteredStats": stats,
            "candidates": candidates,
        }


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Antigravity qqmusic-companion Python bridge")
    p.add_argument("--cred-file", default=str(DEFAULT_CRED_FILE))
    p.add_argument("--qr-dir", default=str(DEFAULT_QR_DIR))
    p.add_argument("--qr-image", default=str(DEFAULT_QR_IMAGE))
    sub = p.add_subparsers(dest="cmd", required=True)

    d = sub.add_parser("deps")
    d.add_argument("--verify", action="store_true")

    qs = sub.add_parser("qr-start")
    qs.add_argument("--type", default="qq", choices=["qq", "wx", "mobile"])
    qs.add_argument("--with-data-url", action="store_true")

    qp = sub.add_parser("qr-poll")
    qp.add_argument("--id", required=True)
    qp.add_argument("--timeout", type=int, default=20)
    qp.add_argument("--check-musicid", type=int, default=0)

    qm = sub.add_parser("qr-mobile-wait")
    qm.add_argument("--id", required=True)
    qm.add_argument("--timeout", type=int, default=25)
    qm.add_argument("--check-musicid", type=int, default=0)

    qmw = sub.add_parser("qr-mobile-watch")
    qmw.add_argument("--id", required=True)
    qmw.add_argument("--timeout", type=int, default=180)
    qmw.add_argument("--check-musicid", type=int, default=0)

    qc = sub.add_parser("qr-cancel")
    qc.add_argument("--id", required=True)

    w = sub.add_parser("whoami")
    w.add_argument("--refresh", action="store_true")

    ui = sub.add_parser("user-info")
    ui.add_argument("--euin", required=True)

    ua = sub.add_parser("user-albums")
    ua.add_argument("--euin", required=True)
    ua.add_argument("--page", type=int, default=1)
    ua.add_argument("--num", type=int, default=30)

    s = sub.add_parser("search")
    s.add_argument("--type", default="album")
    s.add_argument("--keyword", required=True)
    s.add_argument("--num", type=int, default=10)
    s.add_argument("--page", type=int, default=1)

    a = sub.add_parser("album-detail")
    a.add_argument("--id", required=True)
    a.add_argument("--songs", type=int, default=20)

    so = sub.add_parser("song-detail")
    so.add_argument("--id", required=True)
    so.add_argument("--no-lyric", action="store_true")

    r = sub.add_parser("recommend")
    r.add_argument("--kind", default="guess", choices=["home", "guess", "radar", "newsong", "songlist"])
    r.add_argument("--num", type=int, default=15)

    t = sub.add_parser("taste")
    t.add_argument("--num", type=int, default=15)

    cm = sub.add_parser("comments")
    cm.add_argument("--biz-type", default="song")
    cm.add_argument("--biz-id", type=int, required=True)
    cm.add_argument("--kind", default="hot", choices=["hot", "new", "recommend"])
    cm.add_argument("--num", type=int, default=15)
    cm.add_argument("--page", type=int, default=1)

    cp = sub.add_parser("comment-post")
    cp.add_argument("--biz-type", default="song")
    cp.add_argument("--biz-id", type=int, required=True)
    cp.add_argument("--content", default="")
    cp.add_argument("--reply-id", default="")
    cp.add_argument("--at-list", default="")
    cp.add_argument("--pic-url", default="")
    cp.add_argument("--pic-size", default="")

    ui_img = sub.add_parser("upload-comment-image")
    ui_img.add_argument("--file", required=True)

    cd = sub.add_parser("comment-delete")
    cd.add_argument("--cm-id", required=True)

    ss = sub.add_parser("singer-similar")
    ss.add_argument("--mid", default="")
    ss.add_argument("--keyword", default="")
    ss.add_argument("--num", type=int, default=10)

    sa = sub.add_parser("singer-albums")
    sa.add_argument("--mid", required=True)
    sa.add_argument("--page", type=int, default=1)
    sa.add_argument("--num", type=int, default=15)
    sa.add_argument("--filter", default="all", choices=["all", "studio", "ep", "live"])

    dg = sub.add_parser("digger-scan")
    dg.add_argument("--seeds", default="")
    dg.add_argument("--artists", default="")
    dg.add_argument("--page", type=int, default=2)
    dg.add_argument("--limit", type=int, default=12)
    dg.add_argument("--min-comments", type=int, default=3)
    dg.add_argument("--max-comments", type=int, default=800)
    dg.add_argument("--min-tracks", type=int, default=4)
    dg.add_argument("--exclude-ids", default="")
    return p


HANDLERS = {
    "deps": cmd_deps,
    "qr-start": cmd_qr_start,
    "qr-poll": cmd_qr_poll,
    "qr-mobile-wait": cmd_qr_mobile_wait,
    "qr-mobile-watch": cmd_qr_mobile_watch,
    "qr-cancel": cmd_qr_cancel,
    "whoami": cmd_whoami,
    "user-info": cmd_user_info,
    "user-albums": cmd_user_albums,
    "search": cmd_search,
    "album-detail": cmd_album_detail,
    "song-detail": cmd_song_detail,
    "recommend": cmd_recommend,
    "taste": cmd_taste,
    "comments": cmd_comments,
    "comment-post": cmd_comment_post,
    "upload-comment-image": cmd_upload_comment_image,
    "comment-delete": cmd_comment_delete,
    "singer-similar": cmd_singer_similar,
    "singer-albums": cmd_singer_albums,
    "digger-scan": cmd_digger_scan,
}


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        result = asyncio.run(HANDLERS[args.cmd](args))
        emit(result)
        return 0 if result.get("ok") else 1
    except Exception as exc:
        emit(error_payload(exc))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
