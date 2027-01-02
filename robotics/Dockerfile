FROM node:24-alpine AS viewer
WORKDIR /lab
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY src src
COPY caretaker caretaker
COPY robotics/viewer robotics/viewer
RUN ./node_modules/.bin/esbuild robotics/viewer/app.js --bundle --loader:.html=text --target=es2021 --minify --outfile=/bundle.js

FROM python:3.12-slim
WORKDIR /lab
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 POLLEN_TWIN_HOST=0.0.0.0
RUN apt-get update && apt-get install -y --no-install-recommends libgl1 libglfw3 libgomp1 && rm -rf /var/lib/apt/lists/*
COPY robotics/requirements-viewer.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt
COPY robotics robotics
COPY --from=viewer /bundle.js robotics/viewer/bundle.js
COPY src/style.css src/
COPY caretaker/index.html caretaker/style.css caretaker/
COPY caretaker/previews/pollen.svg caretaker/previews/
RUN useradd --create-home warehouse && mkdir -p /data/incidents && chown warehouse /data/incidents
USER warehouse
RUN python -c "from robotics.viewer.server import TwinRuntime,LIVE_FLEET; rt=TwinRuntime(auto_start=False,assignment=LIVE_FLEET); m=rt.step_once()['meta']; assert len(m['trucks'])==4 and all(t['ready'] for t in m['trucks']); rt.shutdown()"
CMD ["python","-m","robotics.viewer.server"]
