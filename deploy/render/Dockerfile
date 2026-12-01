FROM node:22-alpine AS frontend
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.14-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
COPY scripts/data/requirements.txt scripts/data/requirements.txt
COPY scripts/model/requirements.txt scripts/model/requirements.txt
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
# Four Replay stories use the forecast planner. PPO is optional and uses more memory.
ARG INSTALL_PPO=false
COPY scripts/rl/requirements*.txt scripts/rl/
RUN if [ "$INSTALL_PPO" = "true" ]; then pip install --no-cache-dir -r scripts/rl/requirements-ppo.txt; fi
COPY backend/ backend/
COPY artifacts/ artifacts/
COPY scripts/model/ scripts/model/
COPY data/manifests/chicago/app_stations.csv data/manifests/chicago/app_stations.csv
COPY reports/final_pipeline_audit/features/feature_schema.json reports/final_pipeline_audit/features/feature_schema.json
COPY reports/final_pipeline_audit/trip_od/planner_od.csv reports/final_pipeline_audit/trip_od/planner_od.csv
COPY --from=frontend /web/dist frontend/dist
ENV BIKEFLOW_LIVE=0 PYTHONUNBUFFERED=1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 PORT=10000
EXPOSE 10000
CMD ["sh", "-c", "exec python -m uvicorn backend.web:app --host 0.0.0.0 --port ${PORT:-10000} --no-access-log"]
