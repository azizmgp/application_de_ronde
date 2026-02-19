const path = require('path');
const fs = require('fs');
const { getOfflineDB } = require('../db/offline-db-service');
const { getHybridDB } = require('../db/hybrid-db-service');
const { getHybridMinio } = require('../services/hybrid-minio-service');

/**
 * Service de préchargement des types de rondes
 * Copie les types de rondes depuis PostgreSQL vers SQLite pour le mode offline
 */
class TypeRondePreloader {
    constructor() {
        this.offlineDB = null;
        this.onlineDB = null;
        this.minioService = null;
    }

    /**
     * Initialise les services nécessaires
     */
    async initialize() {
        this.offlineDB = getOfflineDB();
        if (!this.offlineDB.isInitialized) {
            await this.offlineDB.initialize();
        }
        
        this.onlineDB = getHybridDB();
        this.minioService = getHybridMinio();
    }

    /**
     * Précharge tous les types de rondes depuis PostgreSQL vers SQLite
     */
    async preloadAllTypes() {
        try {
            console.log('📥 [PRELOAD] Début du préchargement des types de rondes...');
            
            await this.initialize();
            
            // 1. Récupérer tous les types actifs depuis PostgreSQL
            const typesQuery = `
                SELECT id, nom, description, excel_path, excel_file, 
                       minio_excel_key, logo_path, config, actif, created_by, date_creation
                FROM ronde_types 
                WHERE actif = true
                ORDER BY nom
            `;
            
            let types;
            try {
                const result = await this.onlineDB.query(typesQuery);
                types = result.rows;
            } catch (error) {
                console.error('[PRELOAD] Erreur récupération types depuis PostgreSQL:', error);
                throw new Error('Impossible de récupérer les types de rondes depuis PostgreSQL');
            }
            
            if (types.length === 0) {
                console.warn('[PRELOAD] Aucun type de ronde trouvé dans PostgreSQL');
                return { success: true, count: 0, message: 'Aucun type à précharger' };
            }
            
            console.log(`[PRELOAD] ${types.length} types de rondes trouvés`);
            
            let preloadedCount = 0;
            let errorCount = 0;
            
            // 2. Pour chaque type, récupérer les fichiers et précharger
            for (const type of types) {
                try {
                    await this.preloadType(type);
                    preloadedCount++;
                    console.log(`[PRELOAD] ✅ Type "${type.nom}" préchargé (${preloadedCount}/${types.length})`);
                } catch (error) {
                    errorCount++;
                    console.error(`[PRELOAD] ❌ Erreur préchargement type "${type.nom}":`, error.message);
                }
            }
            
            // 3. Précharger les images associées
            await this.preloadImages();
            
            console.log(`[PRELOAD] ✅ Préchargement terminé: ${preloadedCount} types, ${errorCount} erreurs`);
            
            return {
                success: true,
                count: preloadedCount,
                errors: errorCount,
                message: `${preloadedCount} types préchargés avec succès`
            };
            
        } catch (error) {
            console.error('[PRELOAD] Erreur lors du préchargement:', error);
            return {
                success: false,
                error: error.message
            };
        }
    }

    /**
     * Précharge un type de ronde spécifique
     */
    async preloadType(type) {
        let excelBuffer = null;
        let logoBuffer = null;
        
        // Récupérer le fichier Excel
        if (type.excel_file) {
            // Déjà en bytea dans PostgreSQL
            excelBuffer = type.excel_file;
            console.log(`[PRELOAD] Fichier Excel depuis bytea PostgreSQL (${excelBuffer.length} bytes)`);
        } else if (type.minio_excel_key) {
            // Depuis MinIO
            try {
                excelBuffer = await this.minioService.getFileBuffer(type.minio_excel_key);
                console.log(`[PRELOAD] Fichier Excel depuis MinIO: ${type.minio_excel_key} (${excelBuffer.length} bytes)`);
            } catch (error) {
                // Ne pas logger chaque erreur individuellement pour éviter le spam
                // Les fichiers manquants sont normaux si non uploadés
            }
        } else if (type.excel_path) {
            // Essayer depuis le chemin
            try {
                excelBuffer = await this.minioService.getFileBuffer(type.excel_path);
                console.log(`[PRELOAD] Fichier Excel depuis chemin: ${type.excel_path} (${excelBuffer.length} bytes)`);
            } catch (error) {
                // Ne pas logger chaque erreur individuellement
            }
        }
        
        if (!excelBuffer) {
            // Log seulement si vraiment important
            console.log(`[PRELOAD] Type "${type.nom}" préchargé sans fichier Excel (normal si non uploadé)`);
        }

        // Enregistrer le fichier Excel sur le disque pour le mode offline (excel_path utilisable sans BLOB)
        let localExcelPath = type.excel_path || type.minio_excel_key || null;
        if (excelBuffer && excelBuffer.length > 0) {
            const dataDir = path.join(process.cwd(), 'data', 'type_de_ronde');
            if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
            const baseName = (type.minio_excel_key || type.excel_path || `type_${type.id}.xlsx`).replace(/[<>:"/\\|?*]/g, '_');
            const safeName = baseName.endsWith('.xlsx') ? baseName : `${baseName}.xlsx`;
            localExcelPath = path.join(dataDir, safeName);
            try {
                fs.writeFileSync(localExcelPath, excelBuffer);
                console.log(`[PRELOAD] Fichier Excel enregistré sur disque: ${localExcelPath}`);
            } catch (e) {
                console.warn('[PRELOAD] Impossible d\'écrire le fichier sur disque:', e.message);
            }
        }

        // Récupérer le logo
        if (type.logo_path) {
            try {
                logoBuffer = await this.minioService.getFileBuffer(type.logo_path);
                // Log seulement si réussi
            } catch (error) {
                // Logo manquant n'est pas bloquant
            }
        }
        
        // Insérer ou mettre à jour dans SQLite
        this.offlineDB.execute(`
            INSERT OR REPLACE INTO ronde_types_offline 
            (id, nom, description, excel_file, excel_path, logo_file, logo_path, config, created_offline, sync_status, last_sync)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, FALSE, 'synced', CURRENT_TIMESTAMP)
        `, [
            type.id,
            type.nom,
            type.description || null,
            excelBuffer, // BLOB
            localExcelPath || type.excel_path || type.minio_excel_key || null,
            logoBuffer, // BLOB
            type.logo_path || null,
            type.config || null
        ]);
    }

    /**
     * Précharge les images associées aux types de rondes
     */
    async preloadImages() {
        try {
            console.log('[PRELOAD] Préchargement des images...');
            
            // Récupérer toutes les images depuis PostgreSQL
            const imagesQuery = `
                SELECT type_ronde_id, etape_numero, image_type, 
                       minio_key, filename, meta
                FROM ronde_images
                ORDER BY type_ronde_id, etape_numero
            `;
            
            let images;
            try {
                const result = await this.onlineDB.query(imagesQuery);
                images = result.rows;
            } catch (error) {
                console.warn('[PRELOAD] Erreur récupération images (table peut ne pas exister):', error.message);
                return; // Non bloquant
            }
            
            if (images.length === 0) {
                console.log('[PRELOAD] Aucune image à précharger');
                return;
            }
            
            console.log(`[PRELOAD] ${images.length} images à précharger`);
            
            let preloadedCount = 0;
            
            for (const img of images) {
                try {
                    // Récupérer l'image depuis MinIO
                    const imageBuffer = await this.minioService.getFileBuffer(img.minio_key);
                    
                    // Insérer dans SQLite
                    this.offlineDB.execute(`
                        INSERT OR REPLACE INTO ronde_images_offline 
                        (type_ronde_id, etape_numero, image_type, image_data, filename)
                        VALUES (?, ?, ?, ?, ?)
                    `, [
                        img.type_ronde_id,
                        img.etape_numero || null,
                        img.image_type || null,
                        imageBuffer, // BLOB
                        img.filename || null
                    ]);
                    
                    preloadedCount++;
                } catch (error) {
                    // Ne pas logger chaque image manquante pour éviter le spam
                    // Les images manquantes sont normales si non uploadées
                }
            }
            
            if (preloadedCount > 0) {
                console.log(`[PRELOAD] ✅ ${preloadedCount} images préchargées`);
            } else {
                console.log(`[PRELOAD] ℹ️ Aucune image disponible à précharger (normal si non uploadées)`);
            }
            
        } catch (error) {
            console.error('[PRELOAD] Erreur préchargement images:', error);
            // Non bloquant, on continue
        }
    }

    /**
     * Vérifie si les types sont déjà préchargés
     */
    async isPreloaded() {
        try {
            if (!this.offlineDB) {
                this.offlineDB = getOfflineDB();
                if (!this.offlineDB.isInitialized) {
                    await this.offlineDB.initialize();
                }
            }
            
            const count = this.offlineDB.queryOne('SELECT COUNT(*) as count FROM ronde_types_offline WHERE created_offline = FALSE');
            return (count?.count || 0) > 0;
        } catch (error) {
            return false;
        }
    }

    /**
     * Obtient le nombre de types préchargés
     */
    async getPreloadedCount() {
        try {
            if (!this.offlineDB) {
                this.offlineDB = getOfflineDB();
                if (!this.offlineDB.isInitialized) {
                    await this.offlineDB.initialize();
                }
            }
            
            const result = this.offlineDB.queryOne('SELECT COUNT(*) as count FROM ronde_types_offline WHERE created_offline = FALSE');
            return result?.count || 0;
        } catch (error) {
            return 0;
        }
    }
}

// Instance singleton
let preloaderInstance = null;

function getTypeRondePreloader() {
    if (!preloaderInstance) {
        preloaderInstance = new TypeRondePreloader();
    }
    return preloaderInstance;
}

module.exports = {
    TypeRondePreloader,
    getTypeRondePreloader
};

