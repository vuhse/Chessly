from django.urls import include, path

urlpatterns = [
    path("", include("chess_app.urls")),
    path("api/auth/", include("chess_app.auth_urls")),
    path("accounts/", include("allauth.urls")),
]
