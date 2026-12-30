FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY index.html shared.js shared-ui.js /srv/
COPY data /srv/data
