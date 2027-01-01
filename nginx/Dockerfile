FROM nginx:1.25-alpine

# Copy our config
COPY nginx.conf /etc/nginx/nginx.conf

# nginx:alpine already exposes 80; nothing else needed.
EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
