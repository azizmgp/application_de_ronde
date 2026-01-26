#!/bin/bash

# Script d'installation du serveur central pour l'application de rondes
# À exécuter sur votre serveur VPS/Cloud

set -e

echo "🚀 Installation du serveur central pour l'application de rondes"
echo "================================================================"

# Variables de configuration
DB_NAME="rondes_db"
DB_USER="rondes_user"
DB_PASSWORD=$(openssl rand -base64 32)
MINIO_ACCESS_KEY="rondes_access_key"
MINIO_SECRET_KEY=$(openssl rand -base64 32)

echo "📋 Configuration:"
echo "  - Base de données: $DB_NAME"
echo "  - Utilisateur DB: $DB_USER"
echo "  - MinIO Access Key: $MINIO_ACCESS_KEY"
echo ""

# 1. Mise à jour du système
echo "🔄 Mise à jour du système..."
apt update && apt upgrade -y

# 2. Installation de Docker et Docker Compose
echo "🐳 Installation de Docker..."
curl -fsSL https://get.docker.com -o get-docker.sh
sh get-docker.sh
usermod -aG docker $USER

# Installation Docker Compose
curl -L "https://github.com/docker/compose/releases/download/v2.20.0/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
chmod +x /usr/local/bin/docker-compose

# 3. Installation de PostgreSQL
echo "🗄️ Installation de PostgreSQL..."
apt install -y postgresql postgresql-contrib

# Configuration PostgreSQL
sudo -u postgres psql -c "CREATE DATABASE $DB_NAME;"
sudo -u postgres psql -c "CREATE USER $DB_USER WITH PASSWORD '$DB_PASSWORD';"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE $DB_NAME TO $DB_USER;"

# 4. Configuration du firewall
echo "🔥 Configuration du firewall..."
ufw allow 22/tcp    # SSH
ufw allow 80/tcp    # HTTP
ufw allow 443/tcp   # HTTPS
ufw allow 5432/tcp  # PostgreSQL
ufw allow 9000/tcp  # MinIO API
ufw allow 9001/tcp  # MinIO Console
ufw --force enable

# 5. Création du fichier docker-compose.yml
echo "📦 Création de la configuration Docker..."
cat > docker-compose.yml << EOF
version: '3.8'

services:
  postgres:
    image: postgres:15
    container_name: rondes_postgres
    environment:
      POSTGRES_DB: $DB_NAME
      POSTGRES_USER: $DB_USER
      POSTGRES_PASSWORD: $DB_PASSWORD
    volumes:
      - postgres_data:/var/lib/postgresql/data
      - ./database_schema_migration_minio.sql:/docker-entrypoint-initdb.d/01-schema.sql
    ports:
      - "5432:5432"
    restart: unless-stopped
    networks:
      - rondes_network

  minio:
    image: minio/minio:latest
    container_name: rondes_minio
    environment:
      MINIO_ROOT_USER: $MINIO_ACCESS_KEY
      MINIO_ROOT_PASSWORD: $MINIO_SECRET_KEY
    volumes:
      - minio_data:/data
    ports:
      - "9000:9000"
      - "9001:9001"
    command: server /data --console-address ":9001"
    restart: unless-stopped
    networks:
      - rondes_network

  nginx:
    image: nginx:alpine
    container_name: rondes_nginx
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx.conf:/etc/nginx/nginx.conf
      - ./ssl:/etc/nginx/ssl
    depends_on:
      - postgres
      - minio
    restart: unless-stopped
    networks:
      - rondes_network

volumes:
  postgres_data:
  minio_data:

networks:
  rondes_network:
    driver: bridge
EOF

# 6. Configuration Nginx
echo "🌐 Configuration Nginx..."
cat > nginx.conf << EOF
events {
    worker_connections 1024;
}

http {
    upstream postgres_backend {
        server postgres:5432;
    }

    upstream minio_backend {
        server minio:9000;
    }

    server {
        listen 80;
        server_name _;

        # Redirection vers HTTPS
        return 301 https://\$server_name\$request_uri;
    }

    server {
        listen 443 ssl http2;
        server_name _;

        # Configuration SSL (à configurer avec Let's Encrypt)
        ssl_certificate /etc/nginx/ssl/cert.pem;
        ssl_certificate_key /etc/nginx/ssl/key.pem;

        # Headers de sécurité
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
        add_header X-Frame-Options DENY always;
        add_header X-Content-Type-Options nosniff always;

        # Proxy vers PostgreSQL (pour les connexions directes)
        location /postgres/ {
            proxy_pass http://postgres_backend/;
            proxy_set_header Host \$host;
            proxy_set_header X-Real-IP \$remote_addr;
            proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto \$scheme;
        }

        # Proxy vers MinIO
        location /minio/ {
            proxy_pass http://minio_backend/;
            proxy_set_header Host \$host;
            proxy_set_header X-Real-IP \$remote_addr;
            proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto \$scheme;
        }

        # Interface web MinIO
        location /minio-console/ {
            proxy_pass http://minio:9001/;
            proxy_set_header Host \$host;
            proxy_set_header X-Real-IP \$remote_addr;
            proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
            proxy_set_header X-Forwarded-Proto \$scheme;
        }
    }
}
EOF

# 7. Création des certificats SSL temporaires
echo "🔐 Configuration SSL..."
mkdir -p ssl
openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
    -keyout ssl/key.pem -out ssl/cert.pem \
    -subj "/C=FR/ST=France/L=Paris/O=RondesApp/CN=localhost"

# 8. Démarrage des services
echo "🚀 Démarrage des services..."
docker-compose up -d

# 9. Initialisation de MinIO
echo "📦 Initialisation de MinIO..."
sleep 10

# Création des buckets MinIO
docker exec rondes_minio mc alias set myminio http://localhost:9000 $MINIO_ACCESS_KEY $MINIO_SECRET_KEY
docker exec rondes_minio mc mb myminio/ronde-configs
docker exec rondes_minio mc mb myminio/ronde-images
docker exec rondes_minio mc mb myminio/ronde-photos
docker exec rondes_minio mc mb myminio/ronde-rapports

# Configuration des politiques de bucket
docker exec rondes_minio mc policy set download myminio/ronde-configs
docker exec rondes_minio mc policy set download myminio/ronde-images
docker exec rondes_minio mc policy set download myminio/ronde-photos
docker exec rondes_minio mc policy set download myminio/ronde-rapports

# 10. Création du fichier de configuration pour les clients
echo "📄 Création de la configuration client..."
cat > client_config.json << EOF
{
    "server": {
        "host": "$(curl -s ifconfig.me)",
        "postgres": {
            "host": "$(curl -s ifconfig.me)",
            "port": 5432,
            "database": "$DB_NAME",
            "user": "$DB_USER",
            "password": "$DB_PASSWORD"
        },
        "minio": {
            "endpoint": "$(curl -s ifconfig.me)",
            "port": 9000,
            "useSSL": true,
            "accessKey": "$MINIO_ACCESS_KEY",
            "secretKey": "$MINIO_SECRET_KEY"
        }
    }
}
EOF

# 11. Création du script de sauvegarde automatique
echo "💾 Configuration des sauvegardes..."
cat > backup.sh << 'EOF'
#!/bin/bash

# Script de sauvegarde automatique
BACKUP_DIR="/backup/$(date +%Y%m%d)"
mkdir -p $BACKUP_DIR

# Sauvegarde PostgreSQL
docker exec rondes_postgres pg_dump -U rondes_user rondes_db > $BACKUP_DIR/database.sql

# Sauvegarde MinIO
docker exec rondes_minio mc mirror myminio/ronde-configs $BACKUP_DIR/minio-configs
docker exec rondes_minio mc mirror myminio/ronde-images $BACKUP_DIR/minio-images
docker exec rondes_minio mc mirror myminio/ronde-photos $BACKUP_DIR/minio-photos
docker exec rondes_minio mc mirror myminio/ronde-rapports $BACKUP_DIR/minio-rapports

# Compression
tar -czf $BACKUP_DIR.tar.gz $BACKUP_DIR
rm -rf $BACKUP_DIR

# Nettoyage des anciennes sauvegardes (garder 7 jours)
find /backup -name "*.tar.gz" -mtime +7 -delete

echo "Sauvegarde terminée: $BACKUP_DIR.tar.gz"
EOF

chmod +x backup.sh

# Ajout au cron pour sauvegarde quotidienne
(crontab -l 2>/dev/null; echo "0 2 * * * /root/backup.sh") | crontab -

# 12. Affichage des informations de connexion
echo ""
echo "🎉 Installation terminée avec succès !"
echo "======================================"
echo ""
echo "📋 Informations de connexion:"
echo "  🌐 Serveur: $(curl -s ifconfig.me)"
echo "  🗄️ PostgreSQL: $(curl -s ifconfig.me):5432"
echo "  📦 MinIO API: $(curl -s ifconfig.me):9000"
echo "  🖥️  MinIO Console: https://$(curl -s ifconfig.me):9001"
echo ""
echo "🔐 Identifiants:"
echo "  Base de données:"
echo "    - Utilisateur: $DB_USER"
echo "    - Mot de passe: $DB_PASSWORD"
echo "    - Base: $DB_NAME"
echo ""
echo "  MinIO:"
echo "    - Access Key: $MINIO_ACCESS_KEY"
echo "    - Secret Key: $MINIO_SECRET_KEY"
echo ""
echo "📄 Configuration client sauvegardée dans: client_config.json"
echo ""
echo "🔒 IMPORTANT:"
echo "  - Changez les mots de passe par défaut"
echo "  - Configurez un certificat SSL valide (Let's Encrypt)"
echo "  - Configurez un nom de domaine"
echo "  - Activez les sauvegardes automatiques"
echo ""
echo "📚 Documentation:"
echo "  - MinIO Console: https://$(curl -s ifconfig.me):9001"
echo "  - Logs: docker-compose logs -f"
echo "" 