FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY index.html shared.js shared-ui.js shared.css mix.js /srv/
COPY fonts /srv/fonts
COPY data /srv/data
