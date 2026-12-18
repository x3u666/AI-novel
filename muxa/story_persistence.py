"""An atomically replaced JSON journal for one running story server."""

import errno
import json
import os
from pathlib import Path
import tempfile
from typing import BinaryIO, Optional

if os.name == 'nt':
    import msvcrt
else:
    import fcntl


def _reject_json_constant(value: str):
    raise ValueError(f'Invalid JSON constant: {value}')


class SessionJournal:
    """Hold an exclusive process lock until the context is closed."""

    def __init__(self, path: Path):
        self.path = Path(path).absolute()
        self.lock_path = self.path.with_name(f'{self.path.name}.lock')
        self._lock_file: Optional[BinaryIO] = None

    def __enter__(self) -> 'SessionJournal':
        if self._lock_file is not None:
            raise RuntimeError('This journal is already open.')
        self.path.parent.mkdir(parents=True, exist_ok=True)
        lock_file = self.lock_path.open('a+b')
        try:
            if os.name == 'nt':
                lock_file.seek(0)
                msvcrt.locking(lock_file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            lock_file.close()
            if exc.errno in (errno.EACCES, errno.EAGAIN, errno.EWOULDBLOCK, errno.EDEADLK):
                raise BlockingIOError(errno.EWOULDBLOCK, 'Session journal is locked', self.lock_path) from exc
            raise
        self._lock_file = lock_file
        return self

    def __exit__(self, _exc_type, _exc_value, _traceback):
        if self._lock_file is not None:
            self._lock_file.close()
            self._lock_file = None

    def _require_lock(self):
        if self._lock_file is None:
            raise RuntimeError('Open the session journal with a context manager before using it.')

    def _sync_directory(self):
        if os.name == 'posix':
            fd = os.open(self.path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)

    def read(self) -> Optional[dict]:
        self._require_lock()
        try:
            with self.path.open(encoding='utf-8') as source:
                document = json.load(source, parse_constant=_reject_json_constant)
        except FileNotFoundError:
            return None
        if not isinstance(document, dict):
            raise ValueError('Session journal must contain a JSON object.')
        return document

    def write(self, document: dict) -> None:
        self._require_lock()
        if not isinstance(document, dict):
            raise ValueError('Session journal requires a JSON object.')

        temporary_path = None
        try:
            with tempfile.NamedTemporaryFile(
                mode='w', encoding='utf-8', newline='\n', dir=self.path.parent,
                prefix=f'.{self.path.name}.', suffix='.tmp', delete=False,
            ) as output:
                temporary_path = Path(output.name)
                json.dump(document, output, ensure_ascii=False, allow_nan=False)
                output.write('\n')
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary_path, self.path)
            temporary_path = None
            self._sync_directory()
        finally:
            if temporary_path is not None:
                temporary_path.unlink(missing_ok=True)

    def erase(self) -> None:
        self._require_lock()
        try:
            self.path.unlink()
        except FileNotFoundError:
            return
        self._sync_directory()
