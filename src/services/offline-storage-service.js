const fs = require('fs');
const path = require('path');

/**
 * Service de stockage offline
 * Gère le stockage hybride : petits fichiers en BLOB SQLite, gros fichiers sur le disque
 */
class OfflineStorageService {
    constructor() {
        // Seuil pour décider entre BLOB et filesystem (5MB)
        this.maxBlobSize = 5 * 1024 * 1024; // 5MB
        
        // Dossier de stockage pour les gros fichiers
        const dataDir = path.join(process.cwd(), 'data');
        this.storagePath = path.join(dataDir, 'storage_offline');
        
        // Créer le dossier s'il n'existe pas
        if (!fs.existsSync(this.storagePath)) {
            fs.mkdirSync(this.storagePath, { recursive: true });
        }
    }

    /**
     * Sauvegarde un fichier (choix automatique BLOB ou filesystem)
     * @param {Buffer} fileBuffer - Le contenu du fichier
     * @param {string} filename - Nom du fichier
     * @param {string} type - Type de fichier ('photo', 'pdf', etc.)
     * @param {string} rondeId - ID de la ronde associée
     * @returns {Object} Informations de stockage
     */
    async saveFile(fileBuffer, filename, type, rondeId) {
        const fileSize = fileBuffer.length;
        const mimeType = this.getMimeType(filename);
        
        // Générer un ID unique pour le fichier
        const fileId = `${type}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        
        if (fileSize > this.maxBlobSize) {
            // Gros fichier → filesystem
            return await this.saveToFilesystem(fileBuffer, filename, type, rondeId, fileId, mimeType);
        } else {
            // Petit fichier → BLOB SQLite
            return {
                id: fileId,
                storage_type: 'blob',
                file_data: fileBuffer,
                filename: filename,
                mime_type: mimeType,
                file_size: fileSize,
                file_path: null
            };
        }
    }

    /**
     * Sauvegarde un fichier sur le disque
     */
    async saveToFilesystem(fileBuffer, filename, type, rondeId, fileId, mimeType) {
        // Créer la structure de dossiers : storage_offline/type/ronde_id/
        const typeDir = path.join(this.storagePath, type);
        const rondeDir = path.join(typeDir, rondeId || 'general');
        
        if (!fs.existsSync(rondeDir)) {
            fs.mkdirSync(rondeDir, { recursive: true });
        }
        
        // Nom de fichier unique
        const timestamp = Date.now();
        const ext = path.extname(filename);
        const baseName = path.basename(filename, ext);
        const uniqueFilename = `${baseName}_${timestamp}${ext}`;
        const filePath = path.join(rondeDir, uniqueFilename);
        
        // Écrire le fichier
        fs.writeFileSync(filePath, fileBuffer);
        
        return {
            id: fileId,
            storage_type: 'filesystem',
            file_path: filePath,
            filename: uniqueFilename,
            mime_type: mimeType,
            file_size: fileBuffer.length,
            file_data: null
        };
    }

    /**
     * Lit un fichier depuis le stockage
     * @param {Object} fileInfo - Informations du fichier (depuis SQLite)
     * @returns {Buffer} Contenu du fichier
     */
    async readFile(fileInfo) {
        if (fileInfo.storage_type === 'filesystem') {
            // Lire depuis le disque
            if (!fs.existsSync(fileInfo.file_path)) {
                throw new Error(`Fichier non trouvé: ${fileInfo.file_path}`);
            }
            return fs.readFileSync(fileInfo.file_path);
        } else {
            // Lire depuis BLOB
            return fileInfo.file_data;
        }
    }

    /**
     * Supprime un fichier
     */
    async deleteFile(fileInfo) {
        if (fileInfo.storage_type === 'filesystem' && fileInfo.file_path) {
            if (fs.existsSync(fileInfo.file_path)) {
                fs.unlinkSync(fileInfo.file_path);
                return true;
            }
        }
        // Pour les BLOB, la suppression se fait via SQLite
        return false;
    }

    /**
     * Obtient le type MIME d'un fichier
     */
    getMimeType(filename) {
        const ext = path.extname(filename).toLowerCase();
        const mimeTypes = {
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.png': 'image/png',
            '.pdf': 'application/pdf',
            '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            '.xls': 'application/vnd.ms-excel'
        };
        return mimeTypes[ext] || 'application/octet-stream';
    }

    /**
     * Calcule la taille totale du stockage
     */
    async getStorageSize() {
        let totalSize = 0;
        
        // Taille des fichiers sur le disque
        if (fs.existsSync(this.storagePath)) {
            totalSize += this.getDirectorySize(this.storagePath);
        }
        
        return totalSize;
    }

    /**
     * Calcule récursivement la taille d'un dossier
     */
    getDirectorySize(dirPath) {
        let totalSize = 0;
        
        try {
            const files = fs.readdirSync(dirPath);
            
            for (const file of files) {
                const filePath = path.join(dirPath, file);
                const stats = fs.statSync(filePath);
                
                if (stats.isDirectory()) {
                    totalSize += this.getDirectorySize(filePath);
                } else {
                    totalSize += stats.size;
                }
            }
        } catch (error) {
            console.error(`[OFFLINE STORAGE] Erreur calcul taille ${dirPath}:`, error);
        }
        
        return totalSize;
    }

    /**
     * Nettoie les fichiers synchronisés de plus de X jours
     */
    async cleanupOldFiles(daysOld = 30) {
        const cutoffDate = new Date();
        cutoffDate.setDate(cutoffDate.getDate() - daysOld);
        
        // Cette fonction sera appelée depuis le service de synchronisation
        // qui marquera les fichiers comme à supprimer
        console.log(`[OFFLINE STORAGE] Nettoyage des fichiers de plus de ${daysOld} jours`);
    }
}

// Instance singleton
let offlineStorageInstance = null;

function getOfflineStorage() {
    if (!offlineStorageInstance) {
        offlineStorageInstance = new OfflineStorageService();
    }
    return offlineStorageInstance;
}

module.exports = {
    OfflineStorageService,
    getOfflineStorage
};




