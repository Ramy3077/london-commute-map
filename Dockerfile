FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY index.html shared.js shared-ui.js /srv/
COPY fairground.html /srv/
COPY fairground /srv/fairground
COPY data /srv/data
