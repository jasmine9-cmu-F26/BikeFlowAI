"""Single-origin production entry point for the built UI and the existing API."""
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from .core import PROJECT
from .main import app as api


def create_app(dist: Path = PROJECT / 'frontend/dist'):
    @asynccontextmanager
    async def lifespan(_):
        # Mounted subapplications do not receive lifespan events automatically.
        async with api.router.lifespan_context(api):
            yield

    application = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    application.mount('/api', api)
    application.mount('/', StaticFiles(directory=dist, html=True, check_dir=False), name='frontend')
    return application


app = create_app()
