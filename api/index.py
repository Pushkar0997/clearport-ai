"""Vercel Python ASGI entrypoint exporting the ClearPort AI FastAPI application."""

from backend.main import app

__all__ = ["app"]
