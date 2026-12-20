from django.contrib.auth import authenticate, get_user_model, login, logout
from django.conf import settings
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from rest_framework import serializers, status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from chess_app.models import PlayerProfile

User = get_user_model()


class RegisterSerializer(serializers.Serializer):
    username = serializers.CharField(min_length=3, max_length=150)
    email = serializers.EmailField()
    password = serializers.CharField(min_length=10, write_only=True, trim_whitespace=False)

    def validate_username(self, value):
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError("This username is already taken.")
        return value

    def validate_email(self, value):
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError("An account with this email already exists.")
        return value

    def validate_password(self, value):
        candidate = User(
            username=self.initial_data.get("username", ""),
            email=self.initial_data.get("email", ""),
        )
        try:
            validate_password(value, user=candidate)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(list(exc.messages)) from exc
        return value

    def create(self, validated_data):
        return User.objects.create_user(**validated_data)


def public_user_data(user):
    profile, _ = PlayerProfile.objects.get_or_create(user=user)
    return {
        "id": user.pk,
        "username": user.get_username(),
        "email": user.email,
        "rating": profile.rating,
        "language": profile.language,
    }


def set_auth_cookies(response, user, refresh_token=None):
    refresh = refresh_token or RefreshToken.for_user(user)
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


def clear_auth_cookies(response):
    response.delete_cookie("chess_access", path="/", samesite="Lax")
    response.delete_cookie("chess_refresh", path="/api/auth/", samesite="Lax")


@method_decorator(csrf_protect, name="dispatch")
class RegisterView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                user = serializer.save()
        except IntegrityError:
            return Response(
                {"detail": "An account with this username or email already exists."},
                status=status.HTTP_409_CONFLICT,
            )

        response = Response(public_user_data(user), status=status.HTTP_201_CREATED)
        set_auth_cookies(response, user)
        return response


@method_decorator(csrf_protect, name="dispatch")
class LoginView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        identifier = request.data.get("identifier")
        password = request.data.get("password")
        if not isinstance(identifier, str) or not isinstance(password, str):
            return Response(
                {"detail": "Enter your email or username and password."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        username = identifier.strip()
        if "@" in username:
            user_record = User.objects.filter(email__iexact=username).first()
            username = user_record.get_username() if user_record else username
        user = authenticate(request, username=username, password=password)
        if user is None:
            return Response(
                {"detail": "The username/email or password is incorrect."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        login(request, user, backend="django.contrib.auth.backends.ModelBackend")
        response = Response(public_user_data(user))
        set_auth_cookies(response, user)
        return response


@method_decorator(csrf_protect, name="dispatch")
class RefreshView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        raw_token = request.COOKIES.get("chess_refresh")
        if not raw_token:
            return Response({"detail": "Authentication required."}, status=status.HTTP_401_UNAUTHORIZED)
        try:
            old_refresh = RefreshToken(raw_token)
            user = User.objects.get(pk=old_refresh["user_id"], is_active=True)
        except (TokenError, User.DoesNotExist, KeyError):
            response = Response(
                {"detail": "Refresh token is invalid or expired."},
                status=status.HTTP_401_UNAUTHORIZED,
            )
            clear_auth_cookies(response)
            return response

        old_refresh.blacklist()
        refresh = RefreshToken.for_user(user)
        response = Response(public_user_data(user))
        set_auth_cookies(response, user, refresh)
        return response


@method_decorator(csrf_protect, name="dispatch")
class LogoutView(APIView):
    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        raw_token = request.COOKIES.get("chess_refresh")
        if raw_token:
            try:
                RefreshToken(raw_token).blacklist()
            except TokenError:
                pass
        logout(request)
        response = Response(status=status.HTTP_204_NO_CONTENT)
        clear_auth_cookies(response)
        return response


class CurrentUserView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response(public_user_data(request.user))
