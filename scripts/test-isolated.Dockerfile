# Used only by scripts/test-isolated.sh. The code is copied in, so no host folder is needed.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp

WORKDIR /work/api

COPY api/requirements.txt api/requirements-test.txt api/constraints.txt ./
RUN pip install --no-cache-dir -r requirements.txt -r requirements-test.txt ruff

COPY . /work
