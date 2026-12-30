FROM caddy:2-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY index.html unfold.html /srv/
COPY unfold /srv/unfold
COPY data /srv/data
