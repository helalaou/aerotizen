import json
import os
import stat

import pytest

from aerotizen import remote

pytestmark = pytest.mark.skipif(os.name == "nt", reason="POSIX permissions")


def mode(path):
    return stat.S_IMODE(os.stat(path).st_mode)


class FakeSocket:
    def __init__(self, token):
        self.token = token

    def recv(self):
        return json.dumps({"event": "ms.channel.connect", "data": {"token": self.token}})


@pytest.fixture
def config(tmp_path, monkeypatch):
    directory = tmp_path / "aerotizen"
    monkeypatch.setattr(remote, "CONFIG_DIR", str(directory))
    old = os.umask(0o022)
    yield directory
    os.umask(old)


def connect(monkeypatch, token):
    monkeypatch.setattr(remote.websocket, "create_connection", lambda *a, **k: FakeSocket(token))
    return remote.Remote("tv").connect()


def test_new_token_is_owner_only(config, monkeypatch):
    connect(monkeypatch, "secret")
    token = config / "tv.token"
    assert token.read_text() == "secret"
    assert mode(config) == 0o700
    assert mode(token) == 0o600
    assert [p.name for p in config.iterdir()] == ["tv.token"], "no temporary file is left behind"


def test_existing_token_and_folder_are_locked_down(config, monkeypatch):
    config.mkdir(mode=0o755)
    os.chmod(config, 0o755)
    token = config / "tv.token"
    token.write_text("secret")
    os.chmod(token, 0o644)
    connect(monkeypatch, "secret")
    assert mode(config) == 0o700
    assert mode(token) == 0o600


def test_replaced_token_stays_owner_only(config, monkeypatch):
    connect(monkeypatch, "first")
    connect(monkeypatch, "second")
    assert (config / "tv.token").read_text() == "second"
    assert mode(config / "tv.token") == 0o600


def test_missing_token_reads_as_none(config):
    assert remote.Remote("tv")._token() is None
    assert not config.exists()
