FROM node:20-alpine

# Create app directory
WORKDIR /app

# Install dependencies first (leverages Docker layer cache)
COPY package*.json ./
RUN npm ci --only=production

# Copy source
COPY . .

# Expose the port Express listens on (set via PORT env in docker-compose)
EXPOSE 5000

# Default command: start the API server
# The `worker` service in docker-compose overrides this with:
#   command: node src/jobs/worker.js
CMD ["node", "src/app.js"]
