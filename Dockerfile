# Orkestratörü kapsayıcıda çalıştırır. AI araçlarını (claude, codex, gemini) ve git sunucusu
# araçlarını (gh, glab) kullandığın imaja ekle; bu dosya yalnızca orkestratörü kurar.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=8787
EXPOSE 8787
# Webhook ile (WEBHOOK_SECRET gerekir). Zamanlayıcıyla çalıştırmak için komutu "dongu 5" yap.
CMD ["node", "src/cli.js", "dinle"]
