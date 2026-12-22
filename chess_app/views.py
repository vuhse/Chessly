import json
from json import JSONDecodeError
from typing import TypedDict

import chess
from django.conf import settings
from django.http import HttpRequest, JsonResponse
from django.shortcuts import render
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_GET, require_POST

GAME_SESSION_KEY = "chess_game"
PUZZLE_FEN = "rnbqkbnr/pppp1p1p/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 2"
PUZZLE_SOLUTION_UCI = "d8h4"


class StoredGame(TypedDict):
    fen: str
    moves: list[str]
    mode: str


@ensure_csrf_cookie
def home(request: HttpRequest):
    return render(request, "chess_app/home.html", {"google_oauth_enabled": settings.GOOGLE_OAUTH_ENABLED})


def _load_game(request: HttpRequest) -> tuple[chess.Board, list[str], StoredGame] | None:
    stored_game = request.session.get(GAME_SESSION_KEY)
    if stored_game is None:
        return None
    if not isinstance(stored_game, dict):
        raise ValueError("Сохранённая партия повреждена.")

    fen = stored_game.get("fen")
    moves = stored_game.get("moves")
    mode = stored_game.get("mode")
    if (
        not isinstance(fen, str)
        or not isinstance(moves, list)
        or not isinstance(mode, str)
        or mode not in {"game", "puzzle"}
    ):
        raise ValueError("Сохранённая партия повреждена.")
    if not all(isinstance(move_text, str) for move_text in moves):
        raise ValueError("Сохранённая партия повреждена.")

    try:
        board = chess.Board(fen)
        if not board.is_valid():
            raise ValueError("Некорректная шахматная позиция.")

        history = []
        for move_text in moves:
            move = chess.Move.from_uci(move_text)
            if move not in board.legal_moves:
                raise ValueError("В сохранённой партии найден нелегальный ход.")
            history.append(board.san(move))
            board.push(move)
    except ValueError as exc:
        raise ValueError("Сохранённая партия повреждена.") from exc

    game: StoredGame = {"fen": fen, "moves": moves, "mode": mode}
    return board, history, game


def _save_game(request: HttpRequest, fen: str, mode: str) -> StoredGame:
    game: StoredGame = {"fen": fen, "moves": [], "mode": mode}
    request.session[GAME_SESSION_KEY] = game
    return game


def _game_data(
    board: chess.Board,
    history: list[str],
    mode: str,
    last_move: str | None = None,
) -> dict:
    outcome = board.outcome(claim_draw=True)
    if outcome is None:
        status = "check" if board.is_check() else "active"
        result = None
    else:
        status = "checkmate" if board.is_checkmate() else "draw"
        result = outcome.result()

    return {
        "fen": board.fen(),
        "turn": "white" if board.turn == chess.WHITE else "black",
        "legalMoves": [move.uci() for move in board.legal_moves],
        "status": status,
        "result": result,
        "lastMove": last_move,
        "history": history,
        "mode": mode,
    }


def _invalid_session_response(request: HttpRequest) -> JsonResponse:
    request.session.pop(GAME_SESSION_KEY, None)
    return JsonResponse(
        {"error": "Сохранённая партия повреждена. Начните новую партию."},
        status=409,
    )


@require_GET
def current_game(request: HttpRequest) -> JsonResponse:
    try:
        game = _load_game(request)
    except ValueError:
        return _invalid_session_response(request)

    if game is None:
        stored_game = _save_game(request, chess.STARTING_FEN, "game")
        board = chess.Board(stored_game["fen"])
        return JsonResponse(_game_data(board, [], stored_game["mode"]))

    board, history, stored_game = game
    return JsonResponse(_game_data(board, history, stored_game["mode"]))


@require_POST
def new_game(request: HttpRequest) -> JsonResponse:
    stored_game = _save_game(request, chess.STARTING_FEN, "game")
    board = chess.Board(stored_game["fen"])
    return JsonResponse(_game_data(board, [], stored_game["mode"]))


@require_POST
def start_puzzle(request: HttpRequest) -> JsonResponse:
    stored_game = _save_game(request, PUZZLE_FEN, "puzzle")
    board = chess.Board(stored_game["fen"])
    return JsonResponse(_game_data(board, [], stored_game["mode"]))


@require_POST
def make_move(request: HttpRequest) -> JsonResponse:
    try:
        payload = json.loads(request.body)
    except (JSONDecodeError, UnicodeDecodeError):
        return JsonResponse({"error": "Ожидается корректный JSON."}, status=400)

    if not isinstance(payload, dict):
        return JsonResponse({"error": "Тело запроса должно быть JSON-объектом."}, status=400)
    if "fen" in payload:
        return JsonResponse(
            {"error": "Позиция партии хранится на сервере и не принимается от клиента."},
            status=400,
        )

    uci = payload.get("move")
    if not isinstance(uci, str):
        return JsonResponse({"error": "Укажите ход move в формате UCI."}, status=400)

    try:
        game = _load_game(request)
    except ValueError:
        return _invalid_session_response(request)
    if game is None:
        return JsonResponse(
            {"error": "Партия не найдена. Обновите страницу и начните заново."},
            status=409,
        )

    board, history, stored_game = game
    try:
        move = chess.Move.from_uci(uci)
    except ValueError:
        return JsonResponse({"error": "Некорректный формат хода."}, status=400)

    if move not in board.legal_moves:
        return JsonResponse({"error": "Этот ход нельзя сделать в данной позиции."}, status=400)
    if stored_game["mode"] == "puzzle" and not history and uci != PUZZLE_SOLUTION_UCI:
        return JsonResponse({"error": "Не тот ход. Попробуйте найти мат."}, status=400)

    san = board.san(move)
    board.push(move)
    stored_game: StoredGame = {
        "fen": stored_game["fen"],
        "moves": stored_game["moves"] + [uci],
        "mode": stored_game["mode"],
    }
    request.session[GAME_SESSION_KEY] = stored_game
    response = _game_data(board, history + [san], stored_game["mode"], last_move=san)
    response["lastMoveUci"] = uci
    return JsonResponse(response)
