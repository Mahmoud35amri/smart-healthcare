# En-têtes de sécurité, inclus par nginx.conf (extension .inc : pas chargé seul comme un fichier .conf).
add_header X-Content-Type-Options nosniff always;
add_header Referrer-Policy same-origin always;
add_header X-Frame-Options DENY always;
# HSTS : ignoré par les navigateurs en HTTP (local), appliqué en production derrière HTTPS.
add_header Strict-Transport-Security "max-age=15552000" always;
