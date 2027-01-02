"""Heavy questions are played one at a time, and dropped when whoever asked has gone."""

import anyio
import pytest
from anyio import to_thread

import api.main
from api.main import Abandoned, Failure, line, my_turn
from harp.fleet import still_wanted


class Asker:
    def __init__(self, gone=False):
        self.gone = gone

    async def is_disconnected(self):
        return self.gone


def ask(asker):
    """Take a turn the way the server does: in a worker thread."""
    def turn():
        with my_turn(asker):
            still_wanted.get()()  # what every run of a shift calls first
            return "played"
    return anyio.run(to_thread.run_sync, turn)


def test_a_turn_is_given_back():
    assert ask(Asker()) == "played" and not line


def test_a_search_stops_when_the_asker_has_gone():
    with pytest.raises(Abandoned):
        ask(Asker(gone=True))
    assert not line


@pytest.fixture
def someone_ahead():
    line.append(object())
    yield
    line.clear()


def test_the_asker_who_leaves_the_line_is_dropped(someone_ahead):
    with pytest.raises(Abandoned):
        ask(Asker(gone=True))
    assert len(line) == 1


@pytest.mark.parametrize("limit, value", [("TURN_SECONDS", 0), ("MOST_WAITING", 0)])
def test_too_long_a_wait_is_refused(someone_ahead, monkeypatch, limit, value):
    monkeypatch.setattr(api.main, limit, value)
    with pytest.raises(Failure) as refused:
        ask(Asker())
    assert refused.value.status == 503 and len(line) == 1
