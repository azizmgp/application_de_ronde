const fs = require('fs');
const path = require('path');

// Fonction pour obtenir l'IP du serveur
function getServerIP() {
    const os = require('os');
    const interfaces = os.networkInterfaces();
    
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                if (!iface.address.startsWith('169.254')) {
                    return iface.address;
                }
            }
        }
    }
    
    return 'localhost';
}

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
        let content = fs.readFileSync(filePath, 'utf8');
        const originalContent = content;
        
        // Détecter les IPs existantes dans le fichier
        const existingIPs = detectIPsInFile(content);
        
        if (existingIPs.length === 0) {
            console.log(`⚠️  ${filePath} - aucune IP détectée`);
            return;
        }
        
        // Remplacer toutes les IPs détectées par la nouvelle IP
        let modified = false;
        existingIPs.forEach(ip => {
            if (ip !== newIP) {
                const regex = new RegExp(`\\b${ip.replace(/\./g, '\\.')}\\b`, 'g');
                content = content.replace(regex, newIP);
                modified = true;
                console.log(`   🔄 ${ip} → ${newIP}`);
            }
        });
        
        if (modified) {
            fs.writeFileSync(filePath, content);
            console.log(`✅ ${filePath} mis à jour`);
        } else {
            console.log(`ℹ️  ${filePath} - déjà configuré avec ${newIP}`);
        }
    } catch (error) {
        console.error(`❌ Erreur lors de la mise à jour de ${filePath}:`, error.message);
    }
}

// Obtenir l'IP du serveur
const serverIP = process.argv[2] || getServerIP();
console.log(`🌐 IP du serveur: ${serverIP}`);

// Mettre à jour les fichiers
console.log('\n📝 Mise à jour des fichiers de configuration...\n');

// Liste des fichiers de configuration à mettre à jour
const configFiles = [
    'config.env',
    'src/config/config.json',
    'server-config.js',
    'deployment/compulab.env'
];

// Mettre à jour chaque fichier
configFiles.forEach(file => {
    if (fs.existsSync(file)) {
        console.log(`\n🔍 Analyse de ${file}...`);
        updateFile(file, serverIP);
    } else {
        console.log(`⚠️  ${file} - fichier non trouvé`);
    }
});

// Vérifier s'il y a d'autres fichiers de config dans src/
console.log('\n🔍 Vérification des autres fichiers dans src/...\n');
const additionalFiles = [
    'src/main.js',
    'src/js/database.js',
    'src/js/minio.js',
    'src/config/hybrid-config.js'
];

additionalFiles.forEach(file => {
    if (fs.existsSync(file)) {
        console.log(`\n🔍 Analyse de ${file}...`);
        updateFile(file, serverIP);
    }
});

console.log(`\n🎉 Configuration mise à jour avec l'IP: ${serverIP}`);
console.log('\n📋 Prochaines étapes:');
console.log('1. Vérifiez que les bases de données sont accessibles sur cette IP');
console.log('2. Reconstruisez l\'application: npm run build');
console.log('3. Testez la connexion depuis un autre PC');
