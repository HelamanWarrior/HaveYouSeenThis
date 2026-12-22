FROM nginx:1.27-alpine

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY site/ /usr/share/nginx/html/
# Self-hosted PeerJS settings replace the empty default
COPY deploy/config.js /usr/share/nginx/html/config.js
RUN rm -f /usr/share/nginx/html/_redirects

EXPOSE 80
