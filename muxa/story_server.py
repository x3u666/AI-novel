"""Serve one local story session backed by the FlyWire turn simulation."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
import gc
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.metadata import version
import json
import logging
from math import isfinite
from pathlib import Path
import re
import sys
from threading import Lock
from time import perf_counter
from typing import Optional
from uuid import UUID

from behaviour_inputs import prepare_inputs
from behaviour_rules import CHANNELS, READOUT_SIZE, calibrated_decision, choose_action, stimulus_levels
from compare_stimuli import ROOT, UPSTREAM
from story_persistence import SessionJournal
from turn_simulation import FlyWireSimulation, TIME_STEP_MS, event_fingerprint

import numpy as np


HOST = '127.0.0.1'
DEFAULT_PORT = 8765
DEFAULT_SEED = 101
WINDOW_MS = 100
STIMULUS_HZ = 150
EXIT_MIN_TURN = 3
MAX_EVENT_LENGTH = 500
MAX_BODY_BYTES = 8192
CYTHON_CACHE = ROOT / 'runs' / 'story-cython-cache'
STATE_FILE = ROOT / 'runs' / 'story-session.json'
JOURNAL_VERSION = 1
SIMULATION_VERSION = 1
TURN_FIELDS = ('turnId', 'afterTurn', 'event', *CHANNELS)
OPTIONAL_TURN_FIELDS = ('exitOpen', 'revealRelic', 'plan', 'intensity')
LOGGER = logging.getLogger(__name__)


class APIError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code


def invalid_request(message):
    return APIError(400, 'INVALID_REQUEST', message)


def canonical_uuid(value, field_name):
    if isinstance(value, str) and len(value) == 36:
        try:
            canonical = str(UUID(value))
        except ValueError:
            pass
        else:
            if canonical == value.lower():
                return canonical
    raise invalid_request(f'{field_name} должен быть UUID.')


def parse_turn(body):
    if body.keys() - set(OPTIONAL_TURN_FIELDS) != set(TURN_FIELDS):
        raise invalid_request('Ожидаются поля turnId, afterTurn, event, reward и warning.')
    turn_id = canonical_uuid(body['turnId'], 'turnId')
    after_turn = body['afterTurn']
    if after_turn is not None:
        after_turn = canonical_uuid(after_turn, 'afterTurn')
    event = body['event'].strip() if isinstance(body['event'], str) else ''
    if not 1 <= len(event) <= MAX_EVENT_LENGTH:
        raise invalid_request(f'Событие должно содержать от 1 до {MAX_EVENT_LENGTH} символов.')
    flags = {channel: body[channel] for channel in CHANNELS}
    flags['exitOpen'] = body.get('exitOpen', 0)
    if 'revealRelic' in body:
        flags['revealRelic'] = body['revealRelic']
    for name, value in flags.items():
        if type(value) is not int or value not in (0, 1):
            raise invalid_request(f'{name} должен быть числом 0 или 1.')
    if 'intensity' in body:
        levels = body['intensity']
        if (not isinstance(levels, dict) or set(levels) != set(CHANNELS)
                or any(type(v) is not int or not 0 <= v <= 100 or flags[k] != int(v > 0)
                       for k, v in levels.items())):
            raise invalid_request('Сила каждого сигнала должна быть целым числом от 0 до 100 и соответствовать флагу.')
        flags['intensity'] = levels
    if 'plan' in body:
        plan = body['plan']
        fields = {'approach', 'withdraw', 'wait', 'memory'}
        if (not isinstance(plan, dict) or set(plan) - {'heroName'} != fields
                or flags['exitOpen'] or 'revealRelic' in flags
                or (isinstance(plan.get('heroName'), str) and len(plan['heroName']) > 64)
                or any(not isinstance(text, str) or not text.strip()
                       or len(text) > (1200 if key == 'memory' else 320) for key, text in plan.items())):
            raise invalid_request('Некорректный план сцены.')
        flags['plan'] = plan
    return dict(turnId=turn_id, afterTurn=after_turn, event=event, **flags)


def simulation_manifest(backend):
    data_digests = {}
    for filename in ('Completeness_783.csv', 'Connectivity_783.parquet', 'model.py',
                     'example.ipynb', 'figures.ipynb'):
        digest = hashlib.sha256()
        with (UPSTREAM / filename).open('rb') as source:
            for block in iter(lambda: source.read(1024 * 1024), b''):
                digest.update(block)
        data_digests[filename] = digest.hexdigest()
    libraries = ('Brian2', 'numpy', 'Cython') if backend == 'cython' else ('Brian2', 'numpy')
    return dict(version=SIMULATION_VERSION, backend=backend, windowMs=WINDOW_MS,
                timeStepMs=TIME_STEP_MS, stimulusHz=STIMULUS_HZ, dataSha256=data_digests,
                packages={name: version(name) for name in libraries})


class StorySimulation:
    def __init__(self, backend, seed):
        groups, _, self.readouts = prepare_inputs()
        self.seed = seed
        self.tension = 0.0
        self.input_count = len(groups[CHANNELS[0]])
        self.input_ids = [neuron for channel in CHANNELS for neuron in groups[channel]]

        # A previous session may have left Brian's shared clock at a later time.
        # On the first session FlyWireSimulation must import Brian after its Cython setup.
        if 'brian2' in sys.modules:
            from brian2 import defaultclock, ms, start_scope
            start_scope()
            defaultclock.set_interval(0 * ms, 0 * ms)
        self.simulation = FlyWireSimulation(backend, self.input_ids, False, CYTHON_CACHE)
        if self.simulation.excluded_input_ids:
            raise RuntimeError('A verified input was absent from the FlyWire graph')

    def step(self, payload, turn_number):
        started = perf_counter()
        window_ticks = round(WINDOW_MS / TIME_STEP_MS)
        rng = np.random.default_rng(np.random.SeedSequence([self.seed, turn_number]))
        draws = rng.random((window_ticks, self.input_count))
        # The per-turn marker keeps binary saves and experiment runs reproducible.
        graded = 'intensity' in payload
        if graded:
            levels, boost = stimulus_levels(payload['intensity'], self.tension)
        else:
            levels = tuple(payload[c] for c in CHANNELS)
        masks = [draws < level * STIMULUS_HZ * TIME_STEP_MS / 1000 for level in levels]
        ticks, slots = np.nonzero(np.concatenate(masks, axis=1))
        events = self.simulation.run_turn(window_ticks, ticks, slots)
        fired_ids = np.unique(events.network[:, 1])
        reward_count, warning_count = (
            int(np.count_nonzero(np.isin(fired_ids, self.readouts[channel])))
            for channel in CHANNELS
        )
        # Replay rebuilds the same tension, including the binary prefix of an old story.
        self.tension = (self.tension + warning_count / READOUT_SIZE) / 2
        activity = dict(activeNeurons=len(fired_ids), networkSpikes=len(events.network))
        if graded:
            action, activity['scores'] = calibrated_decision(reward_count, warning_count)
        else:
            action = choose_action(reward_count, warning_count)
        return dict(
            payload,
            **({'warningBoost': boost} if graded else {}),
            action=action,
            activity=activity,
            rewardCount=reward_count,
            warningCount=warning_count,
            sourceEvents=len(events.source),
            indirectSpikes=int(np.count_nonzero(~np.isin(events.network[:, 1], self.input_ids))),
            sourceSha256=event_fingerprint(events.source),
            networkSha256=event_fingerprint(events.network),
            startMs=(turn_number - 1) * WINDOW_MS,
            endMs=turn_number * WINDOW_MS,
            elapsedMs=round((perf_counter() - started) * 1000, 2),
        )


@dataclass
class Session:
    session_id: str
    seed: int
    status: str = 'starting'
    restoring: bool = False
    pending_id: Optional[str] = None
    exit_open: bool = False
    ended: bool = False
    requests: dict = field(default_factory=dict)
    turns: dict = field(default_factory=dict)

    def snapshot(self):
        return dict(sessionId=self.session_id, status=self.status, turns=list(self.turns.values()),
                    pendingTurnId=self.pending_id, isRestoring=self.restoring and self.status == 'starting')

    def busy(self):
        return self.status == 'starting' or self.pending_id is not None


def validate_activity(turn):
    if 'activity' not in turn:  # Older journals are enriched after verified replay.
        return
    activity = turn['activity']
    if not isinstance(activity, dict):
        raise ValueError('Invalid network activity')
    active = activity.get('activeNeurons')
    spikes = activity.get('networkSpikes')
    if (type(active) is not int or type(spikes) is not int
            or not max(turn['rewardCount'], turn['warningCount']) <= active <= spikes
            or turn['indirectSpikes'] > spikes or bool(active) != bool(spikes)):
        raise ValueError('Invalid network counts')
    if 'intensity' in turn:
        scores = activity.get('scores')
        if (not isinstance(scores, dict) or set(scores) != set(CHANNELS)
                or any(type(v) not in (int, float) or not 0 <= v <= 100 for v in scores.values())):
            raise ValueError('Invalid decision scores')
    elif 'scores' in activity:
        raise ValueError('Unexpected decision scores')


def load_saved_session(document):
    if type(document.get('formatVersion')) is not int or document['formatVersion'] != JOURNAL_VERSION:
        raise ValueError('Unsupported story journal format')
    session_id = canonical_uuid(document.get('sessionId'), 'sessionId')
    seed = document.get('seed')
    turns = document.get('turns')
    if type(seed) is not int or seed < 0 or not isinstance(turns, list):
        raise ValueError('Invalid story journal header')

    session = Session(session_id, seed, restoring=True)
    for number, turn in enumerate(turns, 1):
        if not isinstance(turn, dict):
            raise ValueError('Invalid story journal entry')
        request = parse_turn({name: turn[name] for name in (*TURN_FIELDS, *OPTIONAL_TURN_FIELDS) if name in turn})
        if 'intensity' in request:
            boost = turn.get('warningBoost')
            if type(boost) not in (int, float) or not 0 <= boost <= 0.1:
                raise ValueError('Invalid warning boost')
        elif 'warningBoost' in turn:
            raise ValueError('Unexpected warning boost')
        if session.turns and ('plan' in request) != ('plan' in next(iter(session.turns.values()))):
            raise ValueError('Mixed story modes')
        if 'prose' in turn and (not isinstance(turn['prose'], str) or not 1 <= len(turn['prose']) <= 1200):
            raise ValueError('Invalid saved prose')
        if 'thought' in turn and ('plan' not in turn or 'prose' not in turn
                                  or not isinstance(turn['thought'], str)
                                  or not turn['thought'].strip() or len(turn['thought']) > 140):
            raise ValueError('Invalid saved thought')
        turn_id = request['turnId']
        if (session.ended or turn_id in session.turns
                or request['afterTurn'] != next(reversed(session.turns), None)
                or (request['exitOpen'] and number < EXIT_MIN_TURN)):
            raise ValueError('Invalid story journal turn order')
        if (turn.get('action') not in ('wait', 'approach', 'withdraw')
                or turn.get('startMs') != (number - 1) * WINDOW_MS
                or turn.get('endMs') != number * WINDOW_MS
                or type(turn.get('elapsedMs')) not in (int, float)
                or not isfinite(turn['elapsedMs']) or turn['elapsedMs'] < 0
                or any(type(turn.get(name)) is not int or turn[name] < 0 for name in
                       ('rewardCount', 'warningCount', 'sourceEvents', 'indirectSpikes'))
                or any(not re.fullmatch(r'[0-9a-f]{64}', str(turn.get(name))) for name in
                       ('sourceSha256', 'networkSha256'))):
            raise ValueError('Invalid story journal turn result')
        validate_activity(turn)
        session.exit_open = session.exit_open or request['exitOpen'] == 1
        session.ended = session.exit_open and turn['action'] == 'withdraw'
        if turn.get('escaped') is not session.ended:
            raise ValueError('Inconsistent ending in the story journal')
        session.requests[turn_id] = request
        session.turns[turn_id] = {**turn, **request}
    return session


class StoryService:
    def __init__(self, make_simulation, journal, manifest, default_seed):
        self.make_simulation = make_simulation
        self.journal = journal
        self.manifest = manifest
        self.default_seed = default_seed
        self.invalid_journal = False
        self.session = None
        self.lock = Lock()
        # The worker is the sole owner of the graph and of Brian's runtime state.
        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix='flywire')
        self.simulation = None
        self._restore()

    def _restore(self):
        try:
            document = self.journal.read()
            if document is None:
                return
            self.session = load_saved_session(document)
        except (OSError, ValueError, KeyError, APIError, OverflowError):
            self.invalid_journal = True
            LOGGER.error('Could not read the story journal at %s', self.journal.path)
            return

        if document.get('simulation') != self.manifest:
            self.session.status = 'failed'
            LOGGER.error('Saved story simulation does not match the current build')
            return
        self.worker.submit(self._build, self.session)

    def _write_session(self, session, new_turn=None):
        turns = list(session.turns.values())
        if new_turn is not None:
            turns.append(new_turn)
        self.journal.write(dict(formatVersion=JOURNAL_VERSION, simulation=self.manifest,
                                sessionId=session.session_id, seed=session.seed, turns=turns))

    def _storage_error(self):
        LOGGER.exception('Could not update the story journal at %s', self.journal.path)
        return APIError(503, 'SESSION_SAVE_FAILED', 'Не удалось обновить журнал партии на диске.')

    def _require_valid_journal(self):
        if self.invalid_journal:
            raise APIError(503, 'SESSION_STATE_INVALID', 'Журнал партии повреждён. Проверьте файл сохранения.')

    def start(self, session_id):
        with self.lock:
            self._require_valid_journal()
            if self.session is None:
                session = Session(session_id, self.default_seed)
                try:
                    self._write_session(session)
                except OSError:
                    raise self._storage_error() from None
                self.session = session
                self.worker.submit(self._build, session)
            elif self.session.session_id != session_id:
                raise APIError(409, 'SESSION_EXISTS', 'Сначала закройте текущую партию.')
            return self._snapshot_response(self.session)

    def get(self, session_id):
        with self.lock:
            return self._snapshot_response(self._require_session(session_id))

    def delete(self, session_id):
        with self.lock:
            session = self._require_session(session_id)
            if session.busy():
                raise APIError(409, 'SESSION_BUSY', 'Дождитесь окончания подготовки или хода.')
            try:
                self.journal.erase()
            except OSError:
                raise self._storage_error() from None
            # Queue disposal before releasing the lock so the next start queues after it.
            self.worker.submit(self._discard_simulation)
            self.session = None

    def turn(self, session_id, payload):
        with self.lock:
            session = self._require_session(session_id)
            turn_id = payload['turnId']
            previous = session.requests.get(turn_id)
            if previous is not None and previous != payload:
                raise APIError(409, 'TURN_CONFLICT', 'Этот идентификатор уже использован для другого хода.')
            if turn_id in session.turns:
                return 200, session.snapshot()
            if turn_id == session.pending_id:
                return 202, session.snapshot()
            if session.status == 'failed':
                raise APIError(503, 'SESSION_FAILED', 'Расчёт прерван. Закройте партию и начните заново.')
            if session.busy():
                raise APIError(409, 'SESSION_BUSY', 'Дождитесь окончания подготовки или хода.')
            if session.ended:
                raise APIError(409, 'STORY_FINISHED', 'История завершилась. Начните новую партию.')
            if payload['afterTurn'] != next(reversed(session.turns), None):
                raise APIError(409, 'STALE_TURN', 'Этот ход должен следовать за последним завершённым ходом.')
            turn_number = len(session.turns) + 1
            if session.turns and ('plan' in payload) != ('plan' in next(iter(session.turns.values()))):
                raise APIError(409, 'MODE_CONFLICT', 'Нельзя сменить режим начатой истории.')
            if payload['exitOpen'] and turn_number < EXIT_MIN_TURN:
                raise APIError(409, 'EXIT_LOCKED', f'Выход можно открыть с {EXIT_MIN_TURN}-го хода.')
            session.requests[turn_id] = payload
            session.pending_id = turn_id
            self.worker.submit(self._step, session, payload, turn_number)
            return 202, session.snapshot()

    def narrate(self, session_id, turn_id, prose, thought=None):
        if not isinstance(prose, str) or not 1 <= len(prose.strip()) <= 1200:
            raise invalid_request('Некорректное описание хода.')
        with self.lock:
            session = self._require_session(session_id)
            turn = session.turns.get(turn_id)
            if not turn or ('revealRelic' not in turn and 'plan' not in turn) or session.busy():
                raise APIError(409, 'TURN_UNAVAILABLE', 'Ход недоступен.')
            if 'prose' not in turn:
                if thought is not None and ('plan' not in turn or not isinstance(thought, str)
                                            or not 1 <= len(thought.strip()) <= 140):
                    raise invalid_request('Некорректная мысль героя.')
                session.turns[turn_id] = dict(turn, prose=prose.strip())
                if thought is not None:
                    session.turns[turn_id]['thought'] = thought.strip()
                try:
                    self._write_session(session)
                except OSError:
                    session.turns[turn_id] = turn
                    raise self._storage_error()
            return 200, session.snapshot()

    def close(self):
        self.worker.submit(self._discard_simulation)
        self.worker.shutdown()

    def _require_session(self, session_id):
        self._require_valid_journal()
        if self.session is None or self.session.session_id != session_id:
            raise APIError(404, 'SESSION_NOT_FOUND', 'Партия не найдена.')
        return self.session

    @staticmethod
    def _snapshot_response(session):
        return (202 if session.busy() else 200), session.snapshot()

    def _discard_simulation(self):
        self.simulation = None
        gc.collect()

    def _build(self, session):
        try:
            self.simulation = self.make_simulation(session.seed)
            verified = {}
            for number, (turn_id, saved) in enumerate(session.turns.items(), 1):
                replayed = self.simulation.step(session.requests[turn_id], number)
                if replayed.get('warningBoost') != saved.get('warningBoost'):
                    raise RuntimeError(f'Story replay changed warning boost on turn {number}')
                if any(replayed[name] != saved[name] for name in (
                    'action', 'sourceSha256', 'networkSha256', 'rewardCount', 'warningCount',
                    'sourceEvents', 'indirectSpikes', 'startMs', 'endMs',
                )):
                    raise RuntimeError(f'Story replay did not reproduce turn {number}')
                if 'activity' in saved and saved['activity'] != replayed['activity']:
                    raise RuntimeError(f'Story replay changed network activity on turn {number}')
                # Keep the original elapsed time and prose. Publish only after every
                # event fingerprint has matched, without rewriting the old journal.
                verified[turn_id] = dict(saved, activity=replayed['activity'])
        except Exception:
            LOGGER.exception('Could not prepare session %s', session.session_id)
        else:
            with self.lock:
                session.turns = verified
                session.status = 'ready'
            if session.restoring:
                LOGGER.info('Restored %d turns for session %s', len(session.turns), session.session_id)
            return
        self._mark_failed(session)

    def _step(self, session, payload, turn_number):
        turn_id = payload['turnId']
        try:
            result = self.simulation.step(payload, turn_number)
            with self.lock:
                exit_open = session.exit_open or payload['exitOpen'] == 1
                escaped = exit_open and result['action'] == 'withdraw'
                committed = dict(result, escaped=escaped)
                # Publish the turn only after the journal replacement succeeds.
                self._write_session(session, committed)
                session.exit_open = exit_open
                session.ended = escaped
                session.turns[turn_id] = committed
                session.pending_id = None
        except Exception:
            LOGGER.exception('Could not complete turn %s in session %s', turn_id, session.session_id)
            self._mark_failed(session)

    def _mark_failed(self, session):
        self._discard_simulation()
        with self.lock:
            session.status = 'failed'
            session.pending_id = None


class StoryHTTPServer(ThreadingHTTPServer):
    daemon_threads = False

    def __init__(self, address, service):
        self.service = service
        super().__init__(address, StoryHandler)


class StoryHandler(BaseHTTPRequestHandler):
    timeout = 5

    def _body(self):
        types = self.headers.get_all('Content-Type', [])
        if len(types) != 1 or self.headers.get_content_type() != 'application/json':
            raise invalid_request('Укажите Content-Type application/json.')
        lengths = self.headers.get_all('Content-Length', [])
        if len(lengths) != 1 or self.headers.get('Transfer-Encoding') is not None:
            raise invalid_request('Ожидается запрос с телом JSON.')
        try:
            length = int(lengths[0])
            if not 0 < length <= MAX_BODY_BYTES:
                raise ValueError
            data = self.rfile.read(length)
            if len(data) != length:
                raise ValueError
            body = json.loads(data.decode('utf-8'))
        except (OSError, ValueError, RecursionError):
            raise invalid_request('Не удалось прочитать тело JSON.') from None
        if not isinstance(body, dict):
            raise invalid_request('Тело запроса должно быть объектом JSON.')
        return body

    def _dispatch(self):
        bound_host, bound_port = self.server.server_address
        if self.headers.get_all('Host', []) != [f'{bound_host}:{bound_port}']:
            raise invalid_request('Host должен совпадать с локальным адресом сервиса.')
        service = self.server.service
        path = self.path.partition('?')[0]
        if self.command == 'POST' and path == '/session':
            body = self._body()
            if body.keys() != {'sessionId'}:
                raise invalid_request('Ожидается поле sessionId.')
            return service.start(canonical_uuid(body['sessionId'], 'sessionId'))

        segments = path.split('/')
        if segments[:2] == ['', 'session'] and self.command in ('GET', 'DELETE') and len(segments) == 3:
            session_id = canonical_uuid(segments[2], 'sessionId')
            if self.command == 'GET':
                return service.get(session_id)
            service.delete(session_id)
            return 204, None
        if segments[:2] == ['', 'session'] and self.command == 'POST' and len(segments) == 4 and segments[3] == 'prose':
            body = self._body()
            return service.narrate(canonical_uuid(segments[2], 'sessionId'),
                                   canonical_uuid(body.get('turnId'), 'turnId'), body.get('prose'), body.get('thought'))
        if segments[:2] == ['', 'session'] and self.command == 'POST' and len(segments) == 4 and segments[3] == 'turn':
            session_id = canonical_uuid(segments[2], 'sessionId')
            return service.turn(session_id, parse_turn(self._body()))
        raise APIError(404, 'ROUTE_NOT_FOUND', 'Маршрут не найден.')

    def _handle(self):
        try:
            status, body = self._dispatch()
        except APIError as error:
            status, body = error.status, dict(code=error.code, error=str(error))
        data = json.dumps(body).encode('utf-8') if body is not None else None
        try:
            self.send_response(status)
            self.send_header('Cache-Control', 'no-store')
            if data is not None:
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            if data is not None:
                self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    do_GET = _handle
    do_POST = _handle
    do_DELETE = _handle

    def log_request(self, code='-', size='-'):
        # GET polling is frequent during the first Cython compilation.
        if self.command != 'GET' or str(code).startswith(('4', '5')):
            super().log_request(code, size)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=DEFAULT_PORT)
    parser.add_argument('--backend', choices=('cython', 'numpy'), default='cython')
    parser.add_argument('--seed', type=int, default=DEFAULT_SEED)
    parser.add_argument('--state-file', type=Path, default=STATE_FILE)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535 or args.seed < 0:
        parser.error('port must be 1..65535 and seed must be non-negative')
    logging.basicConfig(level=logging.INFO)
    manifest = simulation_manifest(args.backend)
    with SessionJournal(args.state_file) as journal:
        service = StoryService(lambda seed: StorySimulation(args.backend, seed), journal, manifest, args.seed)
        try:
            with StoryHTTPServer((HOST, args.port), service) as server:
                print(f'FlyWire story listening on http://{HOST}:{args.port} ({args.backend})', flush=True)
                server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            service.close()


if __name__ == '__main__':
    main()
