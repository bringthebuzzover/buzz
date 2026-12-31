"""Unit tests for the crypto primitives (no DB, no app)."""

from __future__ import annotations

import uuid
from datetime import timedelta

import jwt as pyjwt
import pytest

from app.config import settings
from app.security import jwt as buzz_jwt
from app.security.token_crypto import (
    TokenDecryptionError,
    decrypt_token,
    encrypt_token,
)
from app.timeutils import utcnow


def test_access_token_round_trip_carries_role_and_status() -> None:
    uid = uuid.uuid4()
    token = buzz_jwt.create_access_token(uid, "org", "active", token_version=3)
    payload = buzz_jwt.decode_token(token, expected_type=buzz_jwt.ACCESS_TOKEN_TYPE)
    assert payload.sub == str(uid)
    assert payload.type == "access"
    assert payload.role == "org"
    assert payload.status == "active"
    assert payload.ver == 3


def test_refresh_token_round_trip() -> None:
    uid = uuid.uuid4()
    token = buzz_jwt.create_refresh_token(uid)
    payload = buzz_jwt.decode_token(token, expected_type=buzz_jwt.REFRESH_TOKEN_TYPE)
    assert payload.sub == str(uid)
    assert payload.type == "refresh"


def test_test_org_tokens_share_absolute_deadline_across_mints(monkeypatch) -> None:
    issued = utcnow() - timedelta(minutes=10)
    scope = buzz_jwt.TestOrgSession(
        admin_id=uuid.uuid4(),
        admin_token_version=2,
        expires_at=int(issued.timestamp()) + 900,
    )
    user_id = uuid.uuid4()
    for elapsed in (0, 240, 599):
        monkeypatch.setattr(buzz_jwt, "utcnow", lambda: issued + timedelta(seconds=elapsed))
        tokens = (
            (buzz_jwt.create_access_token(user_id, "org", "active", test_org=scope), "access"),
            (buzz_jwt.create_refresh_token(user_id, test_org=scope), "refresh"),
        )
        for token, kind in tokens:
            payload = buzz_jwt.decode_token(token, expected_type=kind)
            assert payload.test_org == scope
            assert payload.exp == scope.expires_at
            assert payload.imp is None
    monkeypatch.setattr(buzz_jwt, "utcnow", lambda: issued - timedelta(minutes=16))
    expired_scope = scope.model_copy(update={"expires_at": int(issued.timestamp()) - 1})
    token = buzz_jwt.create_refresh_token(user_id, test_org=expired_scope)
    with pytest.raises(buzz_jwt.TokenExpiredError):
        buzz_jwt.decode_token(token, expected_type="refresh")


def test_oauth_state_round_trip() -> None:
    token = buzz_jwt.create_oauth_state_token()
    payload = buzz_jwt.decode_token(token, expected_type=buzz_jwt.OAUTH_STATE_TOKEN_TYPE)
    assert payload.type == "oauth_state"
    assert payload.nonce
    assert payload.next is None


def test_oauth_state_allowlists_public_drop_next() -> None:
    drop_id = uuid.uuid4()
    token = buzz_jwt.create_oauth_state_token(next_path=f"/d/{drop_id}")
    payload = buzz_jwt.decode_token(token, expected_type=buzz_jwt.OAUTH_STATE_TOKEN_TYPE)
    assert payload.next == f"/d/{drop_id}"
    dropped = buzz_jwt.create_oauth_state_token(next_path="/org/browse")
    assert (
        buzz_jwt.decode_token(dropped, expected_type=buzz_jwt.OAUTH_STATE_TOKEN_TYPE).next is None
    )
    assert buzz_jwt.allowlisted_oauth_next("/login") is None
    assert buzz_jwt.allowlisted_oauth_next(f"/d/{drop_id}/extra") is None


def test_refresh_token_rejected_as_access() -> None:
    token = buzz_jwt.create_refresh_token(uuid.uuid4())
    with pytest.raises(buzz_jwt.TokenInvalidError):
        buzz_jwt.decode_token(token, expected_type=buzz_jwt.ACCESS_TOKEN_TYPE)


def test_access_token_rejected_as_refresh() -> None:
    token = buzz_jwt.create_access_token(uuid.uuid4(), "org", "active")
    with pytest.raises(buzz_jwt.TokenInvalidError):
        buzz_jwt.decode_token(token, expected_type=buzz_jwt.REFRESH_TOKEN_TYPE)


def test_oauth_state_rejected_as_access_or_refresh() -> None:
    state = buzz_jwt.create_oauth_state_token()
    with pytest.raises(buzz_jwt.TokenInvalidError):
        buzz_jwt.decode_token(state, expected_type=buzz_jwt.ACCESS_TOKEN_TYPE)
    with pytest.raises(buzz_jwt.TokenInvalidError):
        buzz_jwt.decode_token(state, expected_type=buzz_jwt.REFRESH_TOKEN_TYPE)


def test_access_and_refresh_rejected_as_oauth_state() -> None:
    access = buzz_jwt.create_access_token(uuid.uuid4(), "org", "active")
    refresh = buzz_jwt.create_refresh_token(uuid.uuid4())
    with pytest.raises(buzz_jwt.TokenInvalidError):
        buzz_jwt.decode_token(access, expected_type=buzz_jwt.OAUTH_STATE_TOKEN_TYPE)
    with pytest.raises(buzz_jwt.TokenInvalidError):
        buzz_jwt.decode_token(refresh, expected_type=buzz_jwt.OAUTH_STATE_TOKEN_TYPE)


def test_tampered_signature_rejected() -> None:
    token = buzz_jwt.create_access_token(uuid.uuid4(), "org", "active")
    forged = pyjwt.encode(
        {"sub": "x", "type": "access"},
        "a-different-secret-not-settings-key!!",
        algorithm="HS256",
    )
    assert forged != token
    with pytest.raises(buzz_jwt.TokenInvalidError):
        buzz_jwt.decode_token(forged, expected_type=buzz_jwt.ACCESS_TOKEN_TYPE)


def test_expired_token_raises_expired_error() -> None:
    now = utcnow()
    claims = {
        "sub": str(uuid.uuid4()),
        "type": "access",
        "iat": now - timedelta(hours=2),
        "exp": now - timedelta(hours=1),
        "jti": uuid.uuid4().hex,
    }
    expired = pyjwt.encode(claims, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    with pytest.raises(buzz_jwt.TokenExpiredError):
        buzz_jwt.decode_token(expired, expected_type=buzz_jwt.ACCESS_TOKEN_TYPE)


def test_token_encryption_round_trip() -> None:
    plaintext = "ig-long-lived-token-abc123"
    ciphertext = encrypt_token(plaintext)
    assert ciphertext != plaintext
    assert decrypt_token(ciphertext) == plaintext


def test_tampered_ciphertext_rejected() -> None:
    ciphertext = encrypt_token("secret")
    # Flip a character mid-token to break the HMAC while staying base64-shaped.
    idx = len(ciphertext) // 2
    swapped = "A" if ciphertext[idx] != "A" else "B"
    corrupted = ciphertext[:idx] + swapped + ciphertext[idx + 1 :]
    with pytest.raises(TokenDecryptionError):
        decrypt_token(corrupted)


def test_garbage_ciphertext_rejected() -> None:
    with pytest.raises(TokenDecryptionError):
        decrypt_token("not-a-valid-fernet-token")
