// ========================================
// SCRIPT DE MISE À JOUR AUTOMATIQUE DES IP
// ========================================
// Met à jour tous les fichiers de configuration avec la nouvelle IP

const fs = require('fs');
const path = require('path');

// Récupérer l'IP depuis les arguments de ligne de commande
const newIP = process.argv[2];

if (!newIP) {
    console.error('ERREUR: IP du serveur requise');
    console.log('Usage: node update-config-ip.js [IP_SERVEUR]');
    console.log('Exemple: node update-config-ip.js 172.20.10.2');
    process.exit(1);
}

console.log(`Mise a jour de la configuration avec l'IP: ${newIP}`);

// Fonction pour détecter automatiquement les IPs dans un fichier
function detectIPsInFile(content) {
    const ipRegex = /\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b/g;
    const ips = content.match(ipRegex) || [];
    
    // Filtrer les IPs valides (exclure 0.0.0.0, 255.255.255.255, etc.)
    return ips.filter(ip => {
        const parts = ip.split('.');
        return parts.every(part => {
            const num = parseInt(part);
            return num >= 1 && num <= 254;
        });
    });
}

// Fonction pour mettre à jour un fichier avec détection automatique des IPs
function updateFile(filePath, newIP) {
    try {
        if (!fs.existsSync(filePath)) {
            console.log(`Fichier non trouve: ${filePath}`);
            return;
        }

        let content = fs.readFileSync(filePath, 'utf8');
        
        // Détecter les IPs existantes dans le fichier
        const existingIPs = detectIPsInFile(content);
        
        if (existingIPs.length === 0) {
            console.log(`${filePath} - aucune IP detectee`);
            return;
        }
        
        // Remplacer toutes les IPs détectées par la nouvelle IP
        let modified = false;
        existingIPs.forEach(ip => {
            if (ip !== newIP) {
                const regex = new RegExp(`\\b${ip.replace(/\./g, '\\.')}\\b`, 'g');
                content = content.replace(regex, newIP);
                modified = true;
                console.log(`   ${ip} -> ${newIP}`);
            }
        });
        
        if (modified) {
            fs.writeFileSync(filePath, content);
            console.log(`${filePath} mis a jour`);
        } else {
            console.log(`${filePath} - deja configure avec ${newIP}`);
        }
    } catch (error) {
        console.error(`Erreur lors de la mise a jour de ${filePath}:`, error.message);
    }
}

// Liste des fichiers de configuration à mettre à jour
// Note: config.env et src/config/config.json seront régénérés plus tard
const configFiles = [
    'server-config.js',
    'deployment/compulab.env'
];

// Mettre à jour chaque fichier
console.log('\nMise a jour des fichiers de configuration...\n');
configFiles.forEach(file => {
    if (fs.existsSync(file)) {
        console.log(`\nAnalyse de ${file}...`);
        updateFile(file, newIP);
    } else {
        console.log(`${file} - fichier non trouve`);
    }
});

// Générer config.env directement avec la nouvelle IP
console.log('\nGeneration de config.env avec la nouvelle IP...');
try {
    // Supprimer le cache du module pour forcer le rechargement
    delete require.cache[require.resolve('./server-config.js')];
    
    // Recharger server-config.js avec la nouvelle IP
    const config = require('./server-config.js');
    
    // Obtenir la date de déploiement actuelle
    const deploymentDate = new Date().toISOString();
    
    // Générer config.env directement avec la nouvelle IP
    const configEnvContent = `# Configuration de l'Application de Rondes
# ======================================
# Généré automatiquement lors du déploiement
# IP du serveur: ${newIP}
# Date de déploiement: ${deploymentDate}

# Base de données PostgreSQL
# --------------------------
DB_HOST=${newIP}
DB_PORT=${config.postgres.port}
DB_NAME=${config.postgres.database}
DB_USER=${config.postgres.user}
DB_PASSWORD=${config.postgres.password}

# MinIO (Stockage de fichiers)
# -----------------------------
MINIO_ENDPOINT=${newIP}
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
API_HOST=${newIP}
API_PORT=${config.api.port}
API_BASE_URL=http://${newIP}:${config.api.port}

# Sécurité
# --------
NODE_ENV=${config.security.nodeEnv}
ELECTRON_DISABLE_SECURITY_WARNINGS=${config.security.electronDisableSecurityWarnings}
NODE_TLS_REJECT_UNAUTHORIZED=${config.security.nodeTlsRejectUnauthorized}

# Date de déploiement (pour calcul de l'uptime)
DEPLOYMENT_DATE=${deploymentDate}`;

    fs.writeFileSync('config.env', configEnvContent);
    console.log(`✅ config.env genere avec l'IP: ${newIP}`);
    
    // Générer aussi src/config/config.json avec la nouvelle IP
    const configJson = {
        currentMode: "local",
        modes: {
            local: {
                name: "Local",
                description: "Serveur local avec pack universel",
                postgres: {
                    host: newIP,
                    port: config.postgres.port,
                    database: config.postgres.database,
                    user: config.postgres.user,
                    password: config.postgres.password,
                    ssl: false
                },
                minio: {
                    endpoint: newIP,
                    port: config.minio.port,
                    useSSL: config.minio.useSSL,
                    accessKey: config.minio.accessKey,
                    secretKey: config.minio.secretKey,
                    bucket: config.minio.bucket,
                    bucketExports: config.minio.bucketExports
                },
                api: {
                    host: newIP,
                    port: config.api.port,
                    baseUrl: `http://${newIP}:${config.api.port}`
                }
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
    
    // Créer le répertoire s'il n'existe pas
    const configDir = path.dirname('src/config/config.json');
    if (!fs.existsSync(configDir)) {
        fs.mkdirSync(configDir, { recursive: true });
        console.log(`📁 Repertoire cree: ${configDir}`);
    }
    
    fs.writeFileSync('src/config/config.json', JSON.stringify(configJson, null, 2));
    console.log(`✅ src/config/config.json genere avec l'IP: ${newIP}`);
    
} catch (error) {
    console.error('Erreur lors de la generation de config.env:', error.message);
    console.error(error.stack);
}

console.log(`\nConfiguration mise a jour avec succes pour l'IP: ${newIP}`);
console.log('\nFichiers mis a jour:');
console.log('   - server-config.js');
console.log('   - deployment/compulab.env');
console.log('   - config.env (genere automatiquement)');
console.log('   - src/config/config.json');
console.log('\nPret pour le deploiement !');
