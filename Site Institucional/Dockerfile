FROM node:22-bookworm-slim

WORKDIR /app/site

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3-reportlab \
    && rm -rf /var/lib/apt/lists/*

COPY ["Site Institucional/package*.json", "./"]
RUN npm install --omit=dev

COPY ["Site Institucional/app.js", "./"]
COPY ["Site Institucional/public", "./public"]
COPY ["Site Institucional/src", "./src"]
COPY Python/relatorio_custos.py /app/Python/relatorio_custos.py

ENV APP_PORT=3333
EXPOSE 3333

USER node
CMD ["node", "app.js"]
