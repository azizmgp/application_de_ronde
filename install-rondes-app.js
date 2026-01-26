const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

/**
 * Script d'installation intelligent pour l'application de gestion des rondes
 * Propose Docker ou installation manuelle selon les préférences
 */
class RondesAppInstaller {
    constructor() {
        this.rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout
        });
    }

    /**
     * Question avec promesse
     */
    question(prompt) {
        return new Promise((resolve) => {
            this.rl.question(prompt, resolve);
        });
    }

    /**
     * Vérifie si Docker est disponible
     */
    async checkDocker() {
        return new Promise((resolve) => {
            exec('docker --version', (error) => {
                resolve(!error);
            });
        });
    }

    /**
     * Affiche le menu d'installation
     */
    async showInstallMenu() {
        console.log('\n🚀 Installation de l\'Application de Gestion des Rondes');
        console.log('==================================================\n');
        
        const dockerAvailable = await this.checkDocker();
        
        console.log('Options d\'installation disponibles :\n');
        
        if (dockerAvailable) {
            console.log('1️⃣ [RECOMMANDÉ] Installation automatique avec Docker');
            console.log('   ✅ Rapide et simple');
            console.log('   ✅ Environnement isolé');
            console.log('   ✅ Configuration automatique\n');
        }
        
        console.log('2️⃣ Installation manuelle (PostgreSQL + MinIO)');
        console.log('   ✅ Performance native');
        console.log('   ✅ Pas de dépendance Docker');
        console.log('   ✅ Plus de contrôle\n');
        
        console.log('3️⃣ Installation hybride (Docker + Manuel)');
        console.log('   ✅ PostgreSQL en Docker');
        console.log('   ✅ MinIO installé manuellement\n');
        
        console.log('4️⃣ Vérification de l\'environnement existant\n');
        
        console.log('5️⃣ Guide d\'installation MinIO Community Edition\n');
        
        let choice;
        do {
            choice = await this.question('Choisissez une option (1-5): ');
        } while (!['1', '2', '3', '4', '5'].includes(choice));
        
        return choice;
    }

    /**
     * Installation avec Docker
     */
    async installWithDocker() {
        console.log('\n🐳 Installation avec Docker...\n');
        
        try {
            // Démarrer PostgreSQL
            console.log('📦 Démarrage de PostgreSQL...');
            await this.execCommand(`docker run --name postgres-rondes \
                -e POSTGRES_DB=rondes_db \
                -e POSTGRES_USER=rondes_user \
                -e POSTGRES_PASSWORD=rondes_password \
                -p 5432:5432 \
                -d postgres:15`);
            
            // Attendre que PostgreSQL soit prêt
            console.log('⏳ Attente que PostgreSQL soit prêt...');
            await this.sleep(5000);
            
            // Démarrer MinIO
            console.log('📦 Démarrage de MinIO...');
            await this.execCommand(`docker run --name minio-rondes \
                -e MINIO_ROOT_USER=minioadmin \
                -e MINIO_ROOT_PASSWORD=minioadmin \
                -p 9000:9000 \
                -p 9001:9001 \
                -v minio-data:/data \
                -d minio/minio server /data --console-address ":9001"`);
            
            // Attendre que MinIO soit prêt
            console.log('⏳ Attente que MinIO soit prête...');
            await this.sleep(3000);
            
            // Configurer l'application
            await this.configureApp();
            
            console.log('\n✅ Installation Docker terminée avec succès !');
            console.log('🌐 Interface MinIO: http://localhost:9001');
            console.log('🔑 Login MinIO: minioadmin / minioadmin');
            
        } catch (error) {
            console.error('❌ Erreur lors de l\'installation Docker:', error.message);
            throw error;
        }
    }

    /**
     * Installation manuelle
     */
    async installManual() {
        console.log('\n🔧 Installation manuelle...\n');
        
        console.log('📋 Étapes à suivre :\n');
        
        console.log('1️⃣ PostgreSQL :');
        console.log('   - Télécharger depuis : https://www.postgresql.org/download/');
        console.log('   - Installer avec les paramètres par défaut');
        console.log('   - Créer la base de données :');
        console.log('     psql -U postgres');
        console.log('     CREATE DATABASE rondes_db;');
        console.log('     CREATE USER rondes_user WITH PASSWORD \'rondes_password\';');
        console.log('     GRANT ALL PRIVILEGES ON DATABASE rondes_db TO rondes_user;');
        console.log('     \\q\n');
        
        console.log('2️⃣ MinIO Community Edition :');
        console.log('   - Télécharger depuis : https://github.com/minio/minio/releases');
        console.log('   - Windows : minio.exe');
        console.log('   - Linux/Mac : minio (binaire)');
        console.log('   - Créer le dossier : mkdir C:\\minio-data (Windows) ou mkdir /data (Linux/Mac)');
        console.log('   - Démarrer : minio.exe server C:\\minio-data (Windows) ou ./minio server /data (Linux/Mac)');
        console.log('   - Interface : http://localhost:9001');
        console.log('   - Login : minioadmin / minioadmin');
        console.log('   - Créer le bucket "rondes-files"\n');
        
        console.log('📖 Consultez le guide complet : MINIO_SETUP.md\n');
        
        const ready = await this.question('Appuyez sur Entrée quand PostgreSQL et MinIO sont installés et démarrés...');
        
        // Configurer l'application
        await this.configureApp();
        
        console.log('\n✅ Installation manuelle terminée !');
    }

    /**
     * Installation hybride
     */
    async installHybrid() {
        console.log('\n🔄 Installation hybride...\n');
        
        try {
            // PostgreSQL en Docker
            console.log('📦 Démarrage de PostgreSQL avec Docker...');
            await this.execCommand(`docker run --name postgres-rondes \
                -e POSTGRES_DB=rondes_db \
                -e POSTGRES_USER=rondes_user \
                -e POSTGRES_PASSWORD=rondes_password \
                -p 5432:5432 \
                -d postgres:15`);
            
            await this.sleep(5000);
            
            // MinIO manuel
            console.log('🔧 Installation manuelle de MinIO :');
            console.log('   - Télécharger depuis : https://github.com/minio/minio/releases');
            console.log('   - Créer le dossier : mkdir C:\\minio-data (Windows) ou mkdir /data (Linux/Mac)');
            console.log('   - Démarrer : minio.exe server C:\\minio-data (Windows) ou ./minio server /data (Linux/Mac)');
            console.log('   - Interface : http://localhost:9001');
            console.log('   - Login : minioadmin / minioadmin');
            console.log('   - Créer le bucket "rondes-files"\n');
            
            console.log('📖 Consultez le guide complet : MINIO_SETUP.md\n');
            
            const ready = await this.question('Appuyez sur Entrée quand MinIO est installé et démarré...');
            
            // Configurer l'application
            await this.configureApp();
            
            console.log('\n✅ Installation hybride terminée !');
            
        } catch (error) {
            console.error('❌ Erreur lors de l\'installation hybride:', error.message);
            throw error;
        }
    }

    /**
     * Vérification de l'environnement
     */
    async checkEnvironment() {
        console.log('\n🔍 Vérification de l\'environnement...\n');
        
        try {
            // Test PostgreSQL
            console.log('📊 Test PostgreSQL...');
            const { Client } = require('pg');
            const pgClient = new Client({
                host: 'localhost',
                port: 5432,
                user: 'rondes_user',
                password: 'rondes_password',
                database: 'rondes_db'
            });
            
            await pgClient.connect();
            const pgResult = await pgClient.query('SELECT NOW()');
            await pgClient.end();
            console.log('✅ PostgreSQL : OK');
            
            // Test MinIO
            console.log('📦 Test MinIO...');
            const Minio = require('minio');
            const minioClient = new Minio.Client({
                endPoint: 'localhost',
                port: 9000,
                useSSL: false,
                accessKey: 'minioadmin',
                secretKey: 'minioadmin'
            });
            
            await minioClient.listBuckets();
            console.log('✅ MinIO : OK');
            
            // Test application
            console.log('🧪 Test application...');
            const { getHybridDB, getHybridMinio } = require('./src/db/hybrid-db-service');
            const db = getHybridDB();
            const minio = getHybridMinio();
            
            const dbTest = await db.testConnection();
            const minioTest = await minio.testConnection();
            
            if (dbTest.success && minioTest.success) {
                console.log('✅ Application : OK');
                console.log('\n🎉 Environnement prêt pour l\'utilisation !');
            } else {
                console.log('❌ Application : Erreur');
            }
            
        } catch (error) {
            console.log('❌ Erreur lors de la vérification:', error.message);
        }
    }

    /**
     * Guide d'installation MinIO
     */
    async showMinIOGuide() {
        console.log('\n📦 Guide d\'Installation MinIO Community Edition');
        console.log('===============================================\n');
        
        console.log('🎯 MinIO est un stockage d\'objets compatible S3, GRATUIT en version Community Edition.\n');
        
        console.log('📥 TÉLÉCHARGEMENT :');
        console.log('   Windows : https://dl.min.io/server/minio/release/windows-amd64/minio.exe');
        console.log('   Linux   : https://dl.min.io/server/minio/release/linux-amd64/minio');
        console.log('   macOS   : https://dl.min.io/server/minio/release/darwin-amd64/minio\n');
        
        console.log('🚀 INSTALLATION RAPIDE :');
        console.log('   1. Télécharger le binaire MinIO');
        console.log('   2. Créer le dossier de données :');
        console.log('      Windows : mkdir C:\\minio-data');
        console.log('      Linux/Mac : mkdir /data');
        console.log('   3. Démarrer MinIO :');
        console.log('      Windows : minio.exe server C:\\minio-data');
        console.log('      Linux/Mac : ./minio server /data');
        console.log('   4. Accéder à l\'interface : http://localhost:9001');
        console.log('   5. Login : minioadmin / minioadmin');
        console.log('   6. Créer le bucket "rondes-files"\n');
        
        console.log('🔧 CONFIGURATION DANS L\'APPLICATION :');
        console.log('   Modifier src/config/hybrid-config.js :');
        console.log('   minio: {');
        console.log('     endpoint: "localhost",');
        console.log('     port: 9000,');
        console.log('     useSSL: false,');
        console.log('     accessKey: "minioadmin",');
        console.log('     secretKey: "minioadmin",');
        console.log('     bucket: "rondes-files"');
        console.log('   }\n');
        
        console.log('📖 GUIDE COMPLET : Consultez le fichier MINIO_SETUP.md\n');
        
        console.log('⚙️ DÉMARRAGE EN ARRIÈRE-PLAN :');
        console.log('   Windows : Créer un fichier .bat et lancer en arrière-plan');
        console.log('   Linux   : Utiliser systemd ou screen/tmux');
        console.log('   macOS   : Utiliser screen/tmux\n');
        
        console.log('🔍 TESTS :');
        console.log('   curl http://localhost:9000/minio/health/live');
        console.log('   Ouvrir http://localhost:9001 dans le navigateur\n');
        
        const continueChoice = await this.question('Appuyez sur Entrée pour revenir au menu principal...');
    }

    /**
     * Configuration de l'application
     */
    async configureApp() {
        console.log('⚙️ Configuration de l\'application...');
        
        try {
            const { getHybridConfig } = require('./src/config/hybrid-config');
            const config = getHybridConfig();
            
            // Mettre à jour la configuration locale
            config.updateModeConfig('local', {
                postgres: {
                    host: 'localhost',
                    port: 5432,
                    database: 'rondes_db',
                    user: 'rondes_user',
                    password: 'rondes_password',
                    ssl: false
                },
                minio: {
                    endpoint: 'localhost',
                    port: 9000,
                    useSSL: false,
                    accessKey: 'minioadmin',
                    secretKey: 'minioadmin',
                    bucket: 'rondes-files'
                }
            });
            
            console.log('✅ Configuration mise à jour');
            
        } catch (error) {
            console.error('❌ Erreur lors de la configuration:', error.message);
            throw error;
        }
    }

    /**
     * Exécuter une commande
     */
    execCommand(command) {
        return new Promise((resolve, reject) => {
            exec(command, (error, stdout, stderr) => {
                if (error) {
                    reject(error);
                } else {
                    resolve(stdout);
                }
            });
        });
    }

    /**
     * Attendre
     */
    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Installation principale
     */
    async install() {
        try {
            const choice = await this.showInstallMenu();
            
            switch (choice) {
                case '1':
                    await this.installWithDocker();
                    break;
                case '2':
                    await this.installManual();
                    break;
                case '3':
                    await this.installHybrid();
                    break;
                case '4':
                    await this.checkEnvironment();
                    break;
                case '5':
                    await this.showMinIOGuide();
                    break;
            }
            
            if (choice !== '5') {
                console.log('\n🚀 Pour démarrer l\'application : npm start');
                console.log('🧪 Pour tester : node test-hybrid-services.js');
            }
            
        } catch (error) {
            console.error('\n💥 Erreur lors de l\'installation:', error.message);
            console.log('\n📞 Consultez la documentation ou contactez le support.');
        } finally {
            this.rl.close();
        }
    }
}

// Exécution du script
if (require.main === module) {
    const installer = new RondesAppInstaller();
    installer.install();
}

module.exports = RondesAppInstaller; 