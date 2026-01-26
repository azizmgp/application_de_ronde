// ========================================
// CONFIGURATION CENTRALE DU SERVEUR
// ========================================
// Changez UNIQUEMENT cette IP pour déployer sur un autre serveur

const SERVER_IP = '127.0.0.1'; // ← Cette IP sera remplacée automatiquement par le script de déploiement

// ========================================
// Configuration automatique
// ========================================

const config = {
    // Base de données PostgreSQL
    postgres: {
        host: SERVER_IP,
        port: 5433,
        database: 'rondes_db',
        user: 'rondes_user',
        password: 'rondes_password',
        ssl: false
    },
    
    // MinIO (Stockage de fichiers)
    minio: {
        endpoint: SERVER_IP,
        port: 9002,
        useSSL: false,
        accessKey: 'minioadminn',
        secretKey: 'minioadminn',
        bucket: 'rondes-files',
        bucketExports: 'ronde-exports'
    },
    
    // API
    api: {
        host: SERVER_IP,
        port: 3000,
        baseUrl: `http://${SERVER_IP}:3000`
    },
    
    // Email (Gmail)
    email: {
        service: 'gmail',
        user: 'votre_email@gmail.com',
        password: 'votre_mot_de_passe_app'
    },
    
    // Sécurité
    security: {
        nodeEnv: 'development',
        electronDisableSecurityWarnings: true,
        nodeTlsRejectUnauthorized: false
    }
};

// ========================================
// Export pour utilisation dans l'application
// ========================================

module.exports = config;

// ========================================
// Fonction pour générer les fichiers de config
// ========================================

function generateConfigFiles() {
    const fs = require('fs');
    const path = require('path');
    
    console.log(`Configuration du serveur: ${SERVER_IP}`);
    
    // 1. Générer config.env
    const configEnv = `# Configuration de l'Application de Rondes
# ======================================

# Base de données PostgreSQL
# --------------------------
DB_HOST=${config.postgres.host}
DB_PORT=${config.postgres.port}
DB_NAME=${config.postgres.database}
DB_USER=${config.postgres.user}
DB_PASSWORD=${config.postgres.password}

# MinIO (Stockage de fichiers)
# -----------------------------
MINIO_ENDPOINT=${config.minio.endpoint}
MINIO_PORT=${config.minio.port}
MINIO_USE_SSL=${config.minio.useSSL}
MINIO_ACCESS_KEY=${config.minio.accessKey}
MINIO_SECRET_KEY=${config.minio.secretKey}
MINIO_BUCKET=${config.minio.bucket}

# Configuration MinIO pour exports vers IHM
MINIO_BUCKET_EXPORTS=${config.minio.bucketExports}

# Configuration Email (Gmail)
# ---------------------------
EMAIL_SERVICE=${config.email.service}
EMAIL_USER=${config.email.user}
EMAIL_PASSWORD=${config.email.password}

# Configuration serveur
# ---------------------
API_HOST=${config.api.host}
API_PORT=${config.api.port}
API_BASE_URL=${config.api.baseUrl}

# Sécurité
# --------
NODE_ENV=${config.security.nodeEnv}
ELECTRON_DISABLE_SECURITY_WARNINGS=${config.security.electronDisableSecurityWarnings}
NODE_TLS_REJECT_UNAUTHORIZED=${config.security.nodeTlsRejectUnauthorized}`;

    fs.writeFileSync('config.env', configEnv);
    console.log('config.env genere');
    
    // 2. Générer src/config/config.json
    const configJson = {
        currentMode: "local",
        modes: {
            local: {
                name: "Local",
                description: "Serveur local avec pack universel",
                postgres: config.postgres,
                minio: config.minio,
                api: config.api
            }
        },
        autoDetection: {
            enabled: true,
            localTimeout: 5000,
            centralTimeout: 10000
        },
        sync: {
            enabled: true,
            interval: 300000,
            retryAttempts: 3,
            retryDelay: 10000
        }
    };
    
    fs.writeFileSync('src/config/config.json', JSON.stringify(configJson, null, 2));
    console.log('src/config/config.json genere');
    
    console.log(`\nConfiguration mise a jour pour le serveur: ${SERVER_IP}`);
    console.log('\nProchaines etapes:');
    console.log('1. Vérifiez que les bases de données sont accessibles sur cette IP');
    console.log('2. Reconstruisez l\'application: npm run build');
    console.log('3. Testez la connexion depuis un autre PC');
}

// Exporter la fonction de génération
module.exports.generateConfigFiles = generateConfigFiles;

// Exécuter la génération si le script est lancé directement
if (require.main === module) {
    generateConfigFiles();
}
