import asyncio
from collections import deque
from weakref import WeakValueDictionary

_history = {}
_locks = WeakValueDictionary()


def session_lock(session_id):
    return _locks.setdefault(session_id, asyncio.Lock())


def history(session_id):
    return list(_history.get(session_id, ()))


def remember(session_id, question, answer):
    _history.setdefault(session_id, deque(maxlen=5)).append((question, answer))


async def reset(session_id):
    async with session_lock(session_id):
        _history.pop(session_id, None)
