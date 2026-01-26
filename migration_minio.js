const { Client } = require('pg');
const Minio = require('minio');
const fs = require('fs');
const path = require('path');

// Configuration MinIO
const minioClient = new Minio.Client({
    endPoint: 'localhost', // ou votre endpoint MinIO
    port: 9000,
    useSSL: false,
    accessKey: 'minioadmin', // à changer en production
    secretKey: 'minioadmin'  // à changer en production
});

// Configuration PostgreSQL
const pgClient = new Client({
    host: 'localhost',
    port: 5432,
    database: 'rondes_db',
    user: 'rondes_user',
    password: 'rondes_password'
});

// Configuration des buckets MinIO
const BUCKETS = {
    CONFIGS: 'ronde-configs',
    IMAGES: 'ronde-images', 
    PHOTOS: 'ronde-photos',
    RAPPORTS: 'ronde-rapports'
};

/**
 * Initialise les buckets MinIO
 */
async function initializeMinioBuckets() {
    console.log('🔧 Initialisation des buckets MinIO...');
    
    for (const [name, bucketName] of Object.entries(BUCKETS)) {
        try {
            const exists = await minioClient.bucketExists(bucketName);
            if (!exists) {
                await minioClient.makeBucket(bucketName, 'us-east-1');
                console.log(`✅ Bucket créé: ${bucketName}`);
                
                // Configuration des politiques de bucket
                const policy = {
                    Version: '2012-10-17',
                    Statement: [
                        {
                            Effect: 'Allow',
                            Principal: { AWS: ['*'] },
                            Action: ['s3:GetObject'],
                            Resource: [`arn:aws:s3:::${bucketName}/*`]
                        }
                    ]
                };
                
                await minioClient.setBucketPolicy(bucketName, JSON.stringify(policy));
                console.log(`✅ Politique appliquée pour: ${bucketName}`);
            } else {
                console.log(`ℹ️  Bucket existant: ${bucketName}`);
            }
        } catch (error) {
            console.error(`❌ Erreur lors de la création du bucket ${bucketName}:`, error);
        }
    }
}

/**
 * Génère une clé MinIO unique
 */
function generateMinioKey(bucketName, objectType, objectId, filename) {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const timestamp = Math.floor(now.getTime() / 1000);
    
    return `${bucketName}/${objectType}/${year}/${month}/${objectId}_${timestamp}_${filename}`;
}

/**
 * Migre les fichiers Excel des types de ronde
 */
async function migrateExcelFiles() {
    console.log('\n📊 Migration des fichiers Excel...');
    
    try {
        // Récupérer tous les types de ronde avec leurs fichiers Excel
        const result = await pgClient.query(`
            SELECT id, nom, excel_file, excel_path 
            FROM ronde_types 
            WHERE excel_file IS NOT NULL
        `);
        
        console.log(`📋 ${result.rows.length} fichiers Excel à migrer`);
        
        for (const row of result.rows) {
            try {
                const { id, nom, excel_file, excel_path } = row;
                const filename = excel_path || `type_ronde_${id}.xlsx`;
                
                // Générer la clé MinIO
                const minioKey = generateMinioKey(BUCKETS.CONFIGS, 'excel', id, filename);
                
                // Upload vers MinIO
                await minioClient.putObject(
                    BUCKETS.CONFIGS,
                    minioKey,
                    Buffer.from(excel_file),
                    excel_file.length,
                    { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
                );
                
                // Mettre à jour la base de données
                await pgClient.query(`
                    UPDATE ronde_types_new 
                    SET excel_file_key = $1 
                    WHERE id = $2
                `, [minioKey, id]);
                
                console.log(`✅ Excel migré: ${nom} -> ${minioKey}`);
                
            } catch (error) {
                console.error(`❌ Erreur migration Excel pour ID ${row.id}:`, error);
            }
        }
        
    } catch (error) {
        console.error('❌ Erreur lors de la migration des fichiers Excel:', error);
    }
}

/**
 * Migre les images des types de ronde
 */
async function migrateRondeImages() {
    console.log('\n🖼️  Migration des images des types de ronde...');
    
    try {
        const result = await pgClient.query(`
            SELECT id, type_ronde_id, etape_numero, image_type, filename, mime_type, image_data
            FROM ronde_images 
            WHERE image_data IS NOT NULL
        `);
        
        console.log(`📋 ${result.rows.length} images à migrer`);
        
        for (const row of result.rows) {
            try {
                const { id, type_ronde_id, etape_numero, image_type, filename, mime_type, image_data } = row;
                
                // Générer la clé MinIO
                const minioKey = generateMinioKey(BUCKETS.IMAGES, image_type, type_ronde_id, filename);
                
                // Upload vers MinIO
                await minioClient.putObject(
                    BUCKETS.IMAGES,
                    minioKey,
                    Buffer.from(image_data),
                    image_data.length,
                    { 'Content-Type': mime_type || 'image/jpeg' }
                );
                
                // Insérer dans la nouvelle table
                await pgClient.query(`
                    INSERT INTO ronde_images_new 
                    (type_ronde_id, etape_numero, image_type, filename, mime_type, minio_key)
                    VALUES ($1, $2, $3, $4, $5, $6)
                `, [type_ronde_id, etape_numero, image_type, filename, mime_type, minioKey]);
                
                console.log(`✅ Image migrée: ${filename} -> ${minioKey}`);
                
            } catch (error) {
                console.error(`❌ Erreur migration image pour ID ${row.id}:`, error);
            }
        }
        
    } catch (error) {
        console.error('❌ Erreur lors de la migration des images:', error);
    }
}

/**
 * Migre les photos existantes (si stockées sur le système de fichiers)
 */
async function migrateExistingPhotos() {
    console.log('\n📸 Migration des photos existantes...');
    
    try {
        // Vérifier s'il y a des photos dans le dossier data
        const photosDir = path.join(__dirname, 'data', 'photos');
        if (!fs.existsSync(photosDir)) {
            console.log('ℹ️  Aucun dossier photos trouvé');
            return;
        }
        
        // Parcourir les dossiers de rondes
        const rondeDirs = fs.readdirSync(photosDir);
        console.log(`📋 ${rondeDirs.length} dossiers de rondes trouvés`);
        
        for (const rondeDir of rondeDirs) {
            const rondePath = path.join(photosDir, rondeDir);
            if (fs.statSync(rondePath).isDirectory()) {
                const photos = fs.readdirSync(rondePath).filter(f => f.match(/\.(jpg|jpeg|png|gif)$/i));
                
                for (const photo of photos) {
                    try {
                        const photoPath = path.join(rondePath, photo);
                        const photoBuffer = fs.readFileSync(photoPath);
                        const stats = fs.statSync(photoPath);
                        
                        // Générer la clé MinIO
                        const minioKey = generateMinioKey(BUCKETS.PHOTOS, 'ronde', rondeDir, photo);
                        
                        // Upload vers MinIO
                        await minioClient.putObject(
                            BUCKETS.PHOTOS,
                            minioKey,
                            photoBuffer,
                            stats.size,
                            { 'Content-Type': 'image/jpeg' }
                        );
                        
                        // Insérer dans la base de données
                        await pgClient.query(`
                            INSERT INTO ronde_photos 
                            (ronde_id, filename, minio_key, file_size, taken_at)
                            VALUES ($1, $2, $3, $4, NOW())
                        `, [rondeDir, photo, minioKey, stats.size]);
                        
                        console.log(`✅ Photo migrée: ${photo} -> ${minioKey}`);
                        
                    } catch (error) {
                        console.error(`❌ Erreur migration photo ${photo}:`, error);
                    }
                }
            }
        }
        
    } catch (error) {
        console.error('❌ Erreur lors de la migration des photos:', error);
    }
}

/**
 * Migre les rapports PDF existants
 */
async function migrateExistingReports() {
    console.log('\n📄 Migration des rapports PDF...');
    
    try {
        const reportsDir = path.join(__dirname, 'data', 'rapports');
        if (!fs.existsSync(reportsDir)) {
            console.log('ℹ️  Aucun dossier rapports trouvé');
            return;
        }
        
        const reports = fs.readdirSync(reportsDir).filter(f => f.endsWith('.pdf'));
        console.log(`📋 ${reports.length} rapports PDF à migrer`);
        
        for (const report of reports) {
            try {
                const reportPath = path.join(reportsDir, report);
                const reportBuffer = fs.readFileSync(reportPath);
                const stats = fs.statSync(reportPath);
                
                // Extraire l'ID de ronde du nom de fichier
                const match = report.match(/rapport_ronde_(\d+)/);
                const rondeId = match ? match[1] : null;
                
                if (!rondeId) {
                    console.warn(`⚠️  Impossible d'extraire l'ID de ronde de: ${report}`);
                    continue;
                }
                
                // Générer la clé MinIO
                const minioKey = generateMinioKey(BUCKETS.RAPPORTS, 'pdf', rondeId, report);
                
                // Upload vers MinIO
                await minioClient.putObject(
                    BUCKETS.RAPPORTS,
                    minioKey,
                    reportBuffer,
                    stats.size,
                    { 'Content-Type': 'application/pdf' }
                );
                
                // Insérer dans la base de données
                await pgClient.query(`
                    INSERT INTO rapports_new 
                    (ronde_id, minio_key, filename, file_size, date_generation)
                    VALUES ($1, $2, $3, $4, NOW())
                `, [rondeId, minioKey, report, stats.size]);
                
                console.log(`✅ Rapport migré: ${report} -> ${minioKey}`);
                
            } catch (error) {
                console.error(`❌ Erreur migration rapport ${report}:`, error);
            }
        }
        
    } catch (error) {
        console.error('❌ Erreur lors de la migration des rapports:', error);
    }
}

/**
 * Fonction principale de migration
 */
async function runMigration() {
    console.log('🚀 Début de la migration vers MinIO...\n');
    
    try {
        // Connexion à PostgreSQL
        await pgClient.connect();
        console.log('✅ Connexion PostgreSQL établie');
        
        // Initialiser les buckets MinIO
        await initializeMinioBuckets();
        
        // Migrer les données
        await migrateExcelFiles();
        await migrateRondeImages();
        await migrateExistingPhotos();
        await migrateExistingReports();
        
        console.log('\n🎉 Migration terminée avec succès !');
        
    } catch (error) {
        console.error('❌ Erreur lors de la migration:', error);
    } finally {
        await pgClient.end();
    }
}

// Exécuter la migration si le script est appelé directement
if (require.main === module) {
    runMigration();
}

module.exports = {
    runMigration,
    minioClient,
    BUCKETS,
    generateMinioKey
}; 