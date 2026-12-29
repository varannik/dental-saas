# Research mode of the evidence service. Papers and models live in a volume, not in the image.
FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update && apt-get install -y --no-install-recommends libpq5 \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --create-home --uid 10001 evidence
WORKDIR /app
COPY requirements-research.txt ./
RUN pip install -r requirements-research.txt
COPY pyproject.toml ./
COPY evidence ./evidence
COPY docker/index.sh docker/serve.sh ./
# A change to the collection or to how it is built triggers a new index on the next start.
RUN pip install --no-deps . && pip check \
  && cat evidence/data/expanded.json evidence/sql/*.sql evidence/schema.py evidence/corpus.py \
    evidence/changes.py evidence/nli.py evidence/index.py | sha256sum > collection.sha256 \
  && rm -rf evidence build ./*.egg-info \
  && mkdir .research && chown evidence:evidence .research
USER evidence
CMD ["sh", "serve.sh"]
