from rest_framework.authentication import SessionAuthentication
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import JWTAuthentication


class CookieJWTAuthentication(JWTAuthentication):
    def authenticate(self, request):
        authorization = super().authenticate(request)
        if authorization is not None:
            return authorization

        raw_token = request._request.COOKIES.get("chess_access")
        if not raw_token:
            return None

        validated_token = self.get_validated_token(raw_token)
        SessionAuthentication().enforce_csrf(request)
        user = self.get_user(validated_token)
        if not user.is_active:
            raise AuthenticationFailed("User is inactive.")
        return user, validated_token
