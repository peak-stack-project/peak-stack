FROM node:22-bookworm-slim

WORKDIR /app/site

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3-reportlab python3-venv \
    && rm -rf /var/lib/apt/lists/*

COPY ["Site Institucional/package*.json", "./"]
RUN npm install --omit=dev

COPY ["Site Institucional/app.js", "./"]
COPY ["Site Institucional/public", "./public"]
COPY ["Site Institucional/src", "./src"]
COPY Python/relatorio_custos.py Python/relatorio_ram.py Python/relatorio_ocorrencias.py Python/relatorio_disco.py Python/relatorio_cpu.py /app/Python/
RUN python3 -m venv /app/Python/venv \
    && /app/Python/venv/bin/pip install --no-cache-dir mysql-connector-python slack-sdk python-dotenv fpdf2 \
    && chown -R node:node /app/Python

ENV APP_PORT=3333
EXPOSE 3333

USER node
CMD ["node", "app.js"]
