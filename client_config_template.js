// Configuration client pour se connecter au serveur central
// À distribuer avec votre application Electron

const clientConfig = {
    // Configuration du serveur central
    server: {
        // Adresse IP ou nom de domaine de votre serveur
        host: "VOTRE_SERVEUR_IP_OU_DOMAINE.com",
        
        // Configuration PostgreSQL
        postgres: {
            host: "VOTRE_SERVEUR_IP_OU_DOMAINE.com",
            port: 5432,
            database: "rondes_db",
            user: "rondes_user",
            password: "VOTRE_MOT_DE_PASSE_POSTGRES",
            ssl: {
                rejectUnauthorized: false // Pour les certificats auto-signés
            }
        },
        
        // Configuration MinIO
        minio: {
            endPoint: "VOTRE_SERVEUR_IP_OU_DOMAINE.com",
            port: 9000,
            useSSL: true, // Recommandé pour la production
            accessKey: "VOTRE_ACCESS_KEY_MINIO",
            secretKey: "VOTRE_SECRET_KEY_MINIO"
        }
    },
    
    // Configuration de l'application
    app: {
        name: "Application de Rondes",
        version: "2.0.0",
        company: "Votre Entreprise",
        
        // Configuration de la synchronisation
        sync: {
            interval: 30000, // Synchronisation toutes les 30 secondes
            retryAttempts: 3,
            retryDelay: 5000
        },
        
        // Configuration du cache local
        cache: {
            enabled: true,
            maxSize: 100 * 1024 * 1024, // 100 MB
            ttl: 24 * 60 * 60 * 1000 // 24 heures
        }
    },
    
    // Configuration de sécurité
    security: {
        // Chiffrement des données sensibles
        encryption: {
            enabled: true,
            algorithm: "aes-256-gcm"
        },
        
        // Authentification
        auth: {
            sessionTimeout: 8 * 60 * 60 * 1000, // 8 heures
            maxLoginAttempts: 5,
            lockoutDuration: 15 * 60 * 1000 // 15 minutes
        }
    },
    
    // Configuration des logs
    logging: {
        level: "info", // debug, info, warn, error
        file: "logs/app.log",
        maxSize: 10 * 1024 * 1024, // 10 MB
        maxFiles: 5
    }
};

// Fonction pour valider la configuration
function validateConfig(config) {
    const required = [
        'server.host',
        'server.postgres.host',
        'server.postgres.database',
        'server.postgres.user',
        'server.postgres.password',
        'server.minio.endPoint',
        'server.minio.accessKey',
        'server.minio.secretKey'
    ];
    
    const missing = [];
    
    for (const field of required) {
        const value = field.split('.').reduce((obj, key) => obj?.[key], config);
        if (!value) {
            missing.push(field);
        }
    }
    
    if (missing.length > 0) {
        throw new Error(`Configuration manquante: ${missing.join(', ')}`);
    }
    
    return true;
}

// Fonction pour tester la connexion
async function testConnection(config) {
    try {
        // Test connexion PostgreSQL
        const { Client } = require('pg');
        const pgClient = new Client(config.server.postgres);
        await pgClient.connect();
        await pgClient.query('SELECT NOW()');
        await pgClient.end();
        
        // Test connexion MinIO
        const Minio = require('minio');
        const minioClient = new Minio.Client(config.server.minio);
        await minioClient.bucketExists('ronde-configs');
        
        return {
            success: true,
            message: "Connexion réussie au serveur central"
        };
    } catch (error) {
        return {
            success: false,
            error: error.message
        };
    }
}

// Fonction pour générer une configuration par défaut
function generateDefaultConfig(serverHost) {
    return {
        ...clientConfig,
        server: {
            ...clientConfig.server,
            host: serverHost,
            postgres: {
                ...clientConfig.server.postgres,
                host: serverHost
            },
            minio: {
                ...clientConfig.server.minio,
                endPoint: serverHost
            }
        }
    };
}

// Export pour utilisation dans l'application
module.exports = {
    clientConfig,
    validateConfig,
    testConnection,
    generateDefaultConfig
}; 