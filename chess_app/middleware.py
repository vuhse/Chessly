from django.conf import settings
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken


class OAuthJWTBridgeMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        authenticated_user = request.user.is_authenticated
        access_token = request.COOKIES.get("chess_access")
        try:
            token_user_id = AccessToken(access_token)["user_id"] if access_token else None
        except TokenError:
            token_user_id = None
        if (
            authenticated_user
            and token_user_id != request.user.pk
            and request.path.startswith("/accounts/")
        ):
            refresh = RefreshToken.for_user(request.user)
            response.set_cookie(
                "chess_access",
                str(refresh.access_token),
                max_age=300,
                httponly=True,
                secure=not settings.DEBUG,
                samesite="Lax",
                path="/",
            )
            response.set_cookie(
                "chess_refresh",
                str(refresh),
                max_age=14 * 24 * 60 * 60,
                httponly=True,
                secure=not settings.DEBUG,
                samesite="Lax",
                path="/api/auth/",
            )
        return response
