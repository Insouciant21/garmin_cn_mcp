FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_LINK_MODE=copy \
    GARMIN_TOKENSTORE=/data/tokens

RUN pip install --no-cache-dir uv

WORKDIR /app
COPY pyproject.toml ./
COPY src ./src

RUN uv pip install --system --no-cache .

RUN mkdir -p /data/tokens && chmod 700 /data/tokens

ENTRYPOINT ["garmin-cn-sync"]
CMD ["--daemon"]
