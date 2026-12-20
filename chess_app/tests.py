import json

import chess
from django.test import Client, TestCase
from django.urls import reverse

from chess_app.models import PlayerProfile
from chess_app.views import PUZZLE_FEN


class ChessSiteTests(TestCase):
    def post_move(self, move: str, **extra_data):
        return self.client.post(
            reverse("make-move"),
            data=json.dumps({"move": move, **extra_data}),
            content_type="application/json",
        )

    def test_homepage_renders_chess_site_and_sets_csrf_cookie(self):
        response = self.client.get(reverse("home"))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Шахматы")
        self.assertContains(response, "chess-board")
        self.assertContains(response, "promotion-dialog")
        self.assertIn("csrftoken", response.cookies)

    def test_current_game_creates_session_game(self):
        response = self.client.get(reverse("current-game"))
        data = response.json()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(data["turn"], "white")
        self.assertEqual(len(data["legalMoves"]), 20)
        self.assertEqual(data["history"], [])
        self.assertEqual(data["mode"], "game")

    def test_move_is_saved_and_restored_from_session(self):
        self.client.get(reverse("current-game"))
        response = self.post_move("e2e4")
        after_move = response.json()
        restored_game = self.client.get(reverse("current-game")).json()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(after_move["lastMove"], "e4")
        self.assertEqual(after_move["turn"], "black")
        self.assertEqual(after_move["history"], ["e4"])
        self.assertEqual(restored_game["fen"], after_move["fen"])
        self.assertEqual(restored_game["history"], ["e4"])

    def test_move_without_game_returns_conflict(self):
        response = self.post_move("e2e4")

        self.assertEqual(response.status_code, 409)
        self.assertIn("error", response.json())

    def test_client_cannot_replace_the_server_position(self):
        self.client.get(reverse("current-game"))
        response = self.post_move("d8h4", fen=PUZZLE_FEN)

        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get(reverse("current-game")).json()["turn"], "white")

    def test_illegal_move_is_rejected_without_changing_position(self):
        initial = self.client.get(reverse("current-game")).json()
        response = self.post_move("e2e5")

        self.assertEqual(response.status_code, 400)
        self.assertIn("error", response.json())
        self.assertEqual(self.client.get(reverse("current-game")).json()["fen"], initial["fen"])

    def test_selected_promotion_piece_is_preserved(self):
        session = self.client.session
        session["chess_game"] = {
            "fen": "7k/P7/8/8/8/8/8/7K w - - 0 1",
            "moves": [],
            "mode": "game",
        }
        session.save()
        start = self.client.get(reverse("current-game")).json()

        response = self.post_move("a7a8n")
        result = response.json()

        self.assertCountEqual(
            [move for move in start["legalMoves"] if move.startswith("a7a8")],
            ["a7a8q", "a7a8r", "a7a8b", "a7a8n"],
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(result["lastMove"], "a8=N")
        self.assertEqual(
            chess.Board(result["fen"]).piece_at(chess.A8),
            chess.Piece(chess.KNIGHT, chess.WHITE),
        )

    def test_puzzle_is_loaded_on_server_and_checkmate_is_reported(self):
        start = self.client.post(reverse("start-puzzle")).json()
        response = self.post_move("d8h4")
        result = response.json()

        self.assertEqual(start["mode"], "puzzle")
        self.assertEqual(start["turn"], "black")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(result["status"], "checkmate")
        self.assertEqual(result["lastMove"], "Qh4#")

    def test_puzzle_rejects_legal_but_incorrect_move(self):
        self.client.post(reverse("start-puzzle"))
        response = self.post_move("g8f6")

        self.assertEqual(response.status_code, 400)
        self.assertIn("Попробуйте найти мат", response.json()["error"])
        self.assertEqual(self.client.get(reverse("current-game")).json()["mode"], "puzzle")

    def test_invalid_saved_game_returns_conflict_and_is_cleared(self):
        session = self.client.session
        session["chess_game"] = {"fen": "invalid", "moves": [], "mode": "game"}
        session.save()

        response = self.client.get(reverse("current-game"))

        self.assertEqual(response.status_code, 409)
        self.assertNotIn("chess_game", self.client.session)

    def test_move_endpoint_requires_csrf_token(self):
        client = Client(enforce_csrf_checks=True)
        client.get(reverse("home"))
        token = client.cookies["csrftoken"].value

        rejected = client.post(
            reverse("new-game"),
            data="{}",
            content_type="application/json",
        )
        accepted = client.post(
            reverse("new-game"),
            data="{}",
            content_type="application/json",
            HTTP_X_CSRFTOKEN=token,
        )

        self.assertEqual(rejected.status_code, 403)
        self.assertEqual(accepted.status_code, 200)

    def test_malformed_json_is_rejected(self):
        self.client.get(reverse("current-game"))
        response = self.client.post(
            reverse("make-move"),
            data="{",
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 400)


class AuthenticationTests(TestCase):
    registration_data = {
        "username": "chess-player",
        "email": "player@example.com",
        "password": "StrongPass!234",
    }

    def register(self, client=None, **overrides):
        return (client or self.client).post(
            reverse("auth-register"),
            data=json.dumps({**self.registration_data, **overrides}),
            content_type="application/json",
        )

    def test_registration_creates_profile_and_http_only_jwt_cookies(self):
        response = self.register()

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["username"], self.registration_data["username"])
        self.assertEqual(response.json()["rating"], 1200)
        self.assertTrue(PlayerProfile.objects.filter(user__username="chess-player").exists())
        self.assertTrue(response.cookies["chess_access"]["httponly"])
        self.assertTrue(response.cookies["chess_refresh"]["httponly"])
        self.assertNotIn("access", response.json())
        self.assertNotIn("refresh", response.json())

    def test_email_login_sets_jwt_cookies_and_profile_endpoint_uses_them(self):
        self.register()

        response = self.client.post(
            reverse("auth-login"),
            data=json.dumps(
                {"identifier": "PLAYER@example.com", "password": self.registration_data["password"]}
            ),
            content_type="application/json",
        )
        profile = self.client.get(reverse("auth-me"))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(profile.status_code, 200)
        self.assertEqual(profile.json()["email"], self.registration_data["email"])

    def test_invalid_password_does_not_authenticate(self):
        self.register()

        response = self.client.post(
            reverse("auth-login"),
            data=json.dumps({"identifier": "chess-player", "password": "incorrect"}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 401)
        self.assertNotIn("chess_access", response.cookies)

    def test_registration_rejects_case_insensitive_duplicate_email(self):
        self.register()

        response = self.register(email="PLAYER@example.com", username="another-player")

        self.assertEqual(response.status_code, 400)
        self.assertIn("email", response.json())

    def test_refresh_rotates_and_blacklists_previous_refresh_token(self):
        registration = self.register()
        old_refresh = registration.cookies["chess_refresh"].value
        self.client.cookies["chess_refresh"] = old_refresh

        response = self.client.post(reverse("auth-refresh"), data="{}", content_type="application/json")
        replay_client = Client()
        replay_client.cookies["chess_refresh"] = old_refresh
        replay = replay_client.post(
            reverse("auth-refresh"),
            data="{}",
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertNotEqual(response.cookies["chess_refresh"].value, old_refresh)
        self.assertEqual(replay.status_code, 401)

    def test_logout_clears_auth_cookies(self):
        self.register()

        response = self.client.post(reverse("auth-logout"), data="{}", content_type="application/json")

        self.assertEqual(response.status_code, 204)
        self.assertEqual(response.cookies["chess_access"].value, "")
        self.assertEqual(response.cookies["chess_refresh"].value, "")

    def test_homepage_explains_google_login_needs_server_configuration(self):
        response = self.client.get(reverse("home"))

        self.assertContains(response, "Вход через Google настраивается администратором")
