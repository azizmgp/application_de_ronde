/**
 * Service pour l'export JSON des rondes vers l'application mère
 * Gère la création des fichiers JSON pour comparaison avec les valeurs analogiques
 */

const fs = require('fs').promises;
const path = require('path');
const { Pool } = require('pg');

class ExportJsonService {
    constructor() {
        this.pool = new Pool({
            user: process.env.DB_USER || 'postgres',
            host: process.env.DB_HOST || 'localhost',
            database: process.env.DB_NAME || 'rondes_db',
            password: process.env.DB_PASSWORD || 'postgres',
            port: process.env.DB_PORT || 5432,
        });
        
        // Dossier de stockage des exports JSON (pour l'instant en local)
        this.exportDir = path.join(__dirname, '../../data/exports_json');
        this.initializeExportDir();
    }

    /**
     * Initialise le dossier d'export
     */
    async initializeExportDir() {
        try {
            await fs.mkdir(this.exportDir, { recursive: true });
            console.log(`📁 Dossier d'export JSON initialisé: ${this.exportDir}`);
        } catch (error) {
            console.error('❌ Erreur lors de l\'initialisation du dossier d\'export:', error);
        }
    }

    /**
     * Valide une ronde et génère l'export JSON
     * @param {number} rondeId - ID de la ronde à valider
     * @param {number} userId - ID de l'utilisateur qui valide
     * @returns {Promise<Object>} Résultat de la validation
     */
    async validerRonde(rondeId, userId) {
        const client = await this.pool.connect();
        
        try {
            await client.query('BEGIN');
            
            // 1. Marquer la ronde comme terminée
            const updateRondeQuery = `
                UPDATE rondes 
                SET statut = 'terminee', 
                    date_fin = NOW() 
                WHERE id = $1 AND user_id = $2
                RETURNING *
            `;
            const rondeResult = await client.query(updateRondeQuery, [rondeId, userId]);
            
            if (rondeResult.rows.length === 0) {
                throw new Error('Ronde non trouvée ou non autorisée');
            }
            
            const ronde = rondeResult.rows[0];
            
            // 2. Générer l'export JSON via la fonction PostgreSQL
            const exportResult = await client.query(
                'SELECT sauvegarder_export_comparaison($1) as export_id',
                [rondeId]
            );
            
            const exportId = exportResult.rows[0].export_id;
            
            // 3. Récupérer les données JSON générées
            const jsonResult = await client.query(
                'SELECT json_data FROM exports_comparaison WHERE id = $1',
                [exportId]
            );
            
            const jsonData = jsonResult.rows[0].json_data;
            
            // 4. Sauvegarder le fichier JSON
            const filename = `ronde_${rondeId}_${Date.now()}.json`;
            const filePath = path.join(this.exportDir, filename);
            
            await fs.writeFile(filePath, JSON.stringify(jsonData, null, 2), 'utf8');
            
            // 5. Mettre à jour le chemin du fichier dans la base
            await client.query(
                'UPDATE exports_comparaison SET chemin_fichier = $1 WHERE id = $2',
                [filePath, exportId]
            );
            
            await client.query('COMMIT');
            
            console.log(`✅ Ronde ${rondeId} validée et export JSON créé: ${filename}`);
            
            return {
                success: true,
                ronde: ronde,
                exportId: exportId,
                filename: filename,
                filePath: filePath,
                jsonData: jsonData,
                nbMesuresComparaison: jsonData.mesures_comparaison?.length || 0
            };
            
        } catch (error) {
            await client.query('ROLLBACK');
            console.error('❌ Erreur lors de la validation de la ronde:', error);
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Récupère les exports d'une ronde
     * @param {number} rondeId - ID de la ronde
     * @returns {Promise<Array>} Liste des exports
     */
    async getExportsRonde(rondeId) {
        try {
            const result = await this.pool.query(
                'SELECT * FROM v_exports_comparaison WHERE ronde_id = $1 ORDER BY date_export DESC',
                [rondeId]
            );
            
            return result.rows;
        } catch (error) {
            console.error('❌ Erreur lors de la récupération des exports:', error);
            throw error;
        }
    }

    /**
     * Récupère tous les exports en attente de traitement
     * @returns {Promise<Array>} Liste des exports en attente
     */
    async getExportsEnAttente() {
        try {
            const result = await this.pool.query(
                'SELECT * FROM v_exports_comparaison WHERE statut = $1 ORDER BY date_export ASC',
                ['en_attente']
            );
            
            return result.rows;
        } catch (error) {
            console.error('❌ Erreur lors de la récupération des exports en attente:', error);
            throw error;
        }
    }

    /**
     * Marque un export comme traité
     * @param {number} exportId - ID de l'export
     * @returns {Promise<boolean>} Succès de l'opération
     */
    async marquerExportTraite(exportId) {
        try {
            const result = await this.pool.query(
                'UPDATE exports_comparaison SET statut = $1 WHERE id = $2',
                ['traite', exportId]
            );
            
            return result.rowCount > 0;
        } catch (error) {
            console.error('❌ Erreur lors du marquage de l\'export comme traité:', error);
            throw error;
        }
    }

    /**
     * Copie un fichier JSON vers le dossier partagé (pour plus tard)
     * @param {string} sourceFile - Fichier source
     * @param {string} sharedDir - Dossier partagé de destination
     * @returns {Promise<string>} Chemin du fichier copié
     */
    async copyToSharedFolder(sourceFile, sharedDir) {
        try {
            const filename = path.basename(sourceFile);
            const destPath = path.join(sharedDir, filename);
            
            await fs.copyFile(sourceFile, destPath);
            
            console.log(`📋 Fichier copié vers dossier partagé: ${destPath}`);
            return destPath;
        } catch (error) {
            console.error('❌ Erreur lors de la copie vers le dossier partagé:', error);
            throw error;
        }
    }

    /**
     * Ferme la connexion à la base de données
     */
    async close() {
        await this.pool.end();
    }
}

module.exports = ExportJsonService; 