from django.conf import settings
from django.db import models


class PlayerProfile(models.Model):
    class Language(models.TextChoices):
        ENGLISH = "en", "English"
        RUSSIAN = "ru", "Русский"

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="chess_profile",
    )
    rating = models.PositiveIntegerField(default=1200)
    language = models.CharField(max_length=2, choices=Language.choices, default=Language.RUSSIAN)
    games_played = models.PositiveIntegerField(default=0)
    wins = models.PositiveIntegerField(default=0)
    losses = models.PositiveIntegerField(default=0)
    draws = models.PositiveIntegerField(default=0)

    def __str__(self) -> str:
        return f"{self.user.get_username()} ({self.rating})"
