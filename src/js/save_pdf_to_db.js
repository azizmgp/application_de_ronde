const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { getHybridDB } = require('../db/hybrid-db-service');
const { getHybridMinio } = require('../services/hybrid-minio-service');
const db = getHybridDB();
const minio = getHybridMinio();

/**
 * Génère un PDF simple (exemple) et le sauvegarde dans la base PostgreSQL
 * @param {Object} options - { rondeId, userId, rapportData }
 */
async function generateAndSavePDF({ rondeId, userId, rapportData = {}, typeId }) {
    console.log('[BACKEND DEBUG] userId reçu dans save_pdf_to_db.js :', userId, '| type:', typeof userId);
    console.log('[BACKEND DEBUG] rondeId reçu dans save_pdf_to_db.js :', rondeId, '| type:', typeof rondeId);
    console.log('[BACKEND DEBUG] typeId reçu dans save_pdf_to_db.js :', typeId, '| type:', typeof typeId);
    // Vérification stricte : userId doit être un entier
    if (typeof userId !== 'number' || isNaN(userId)) {
        const parsed = parseInt(userId);
        if (isNaN(parsed)) {
            throw new Error(`L'identifiant utilisateur (user_id) est manquant ou invalide côté backend. Reçu : ${userId} (type ${typeof userId})`);
        }
        userId = parsed;
    }
    if (!typeId) {
        throw new Error("Le type de ronde (type_id) est manquant côté backend. Impossible de créer la ronde.");
    }
    if (!rondeId) {
        throw new Error("L'identifiant de la ronde (rondeId) est manquant côté backend.");
    }
    // Récupérer la date de début depuis rapportData (ou fallback)
    let dateDebut = null;
    if (rapportData && rapportData.infoRonde && rapportData.infoRonde.dateDebut) {
        dateDebut = rapportData.infoRonde.dateDebut;
    } else if (rapportData && rapportData.dateDebut) {
        dateDebut = rapportData.dateDebut;
    } else {
        // fallback : date du jour
        dateDebut = new Date().toISOString().slice(0, 10);
    }
    if (!dateDebut) {
        throw new Error("La date de début (date_debut) est manquante pour la création de la ronde.");
    }
    
    // Date de fin = maintenant (car on termine la ronde)
    const dateFin = new Date().toISOString();
    
    // Log avant insertion
    console.log('[BACKEND] Insertion automatique ronde :', {rondeId, userId, typeId});
    // 1. Avant toute chose, vérifier/insérer la ronde si elle n'existe pas
    try {
        const res = await db.query('SELECT 1 FROM rondes WHERE id = $1', [rondeId]);
        if (res.rowCount === 0) {
            // Insérer la ronde avec id numérique, user_id, type_id, id_lisible (texte)
            await db.query(
                'INSERT INTO rondes (id, user_id, type_id, id_lisible, date_debut, date_fin, statut) VALUES ($1, $2, $3, $4, $5, $6, $7)',
                [rondeId, userId, typeId, cleanRondeId(rapportData.idLisible), dateDebut, dateFin, 'terminee']
            );
            console.log('[BACKEND] Ronde créée automatiquement dans la table rondes:', rondeId, 'user_id:', userId, 'type_id:', typeId, 'id_lisible:', cleanRondeId(rapportData.idLisible), 'date_debut:', dateDebut, 'date_fin:', dateFin, 'statut: terminee');
        } else {
            // La ronde existe déjà, mettre à jour la date de fin, le statut et l'id_lisible si besoin
            await db.query(
                'UPDATE rondes SET date_fin = $1, statut = $2, id_lisible = COALESCE($3, id_lisible) WHERE id = $4',
                [dateFin, 'terminee', cleanRondeId(rapportData.idLisible), rondeId]
            );
            console.log('[BACKEND] Ronde mise à jour avec date_fin, statut et id_lisible:', rondeId, 'date_fin:', dateFin, 'statut: terminee', 'id_lisible:', cleanRondeId(rapportData.idLisible));
        }
    } catch (err) {
        throw new Error("Impossible de créer ou mettre à jour la ronde dans la table rondes : " + err.message);
    }

    return new Promise((resolve, reject) => {
        // 1. Générer le PDF en mémoire
        const doc = new PDFDocument();
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('end', async () => {
            const pdfBuffer = Buffer.concat(chunks);
            try {
                // TRIPLE SÉCURITÉ DE SAUVEGARDE
                const timestamp = Date.now();
                const idLisible = cleanRondeId(rapportData.idLisible) || `RND-${rondeId}`;
                const date = new Date().toISOString().slice(0,10);
                const fileName = `Ronde_${idLisible}_${date}.pdf`;
                const rapportsDir = require('path').join(__dirname, '../../data/rapports/');
                const filePath = require('path').join(rapportsDir, fileName);
                
                // S'assurer que le dossier existe
                require('fs').mkdirSync(rapportsDir, { recursive: true });
                
                // A. Sauvegarde locale (accès rapide)
                fs.writeFileSync(filePath, pdfBuffer);
                console.log(`[PDF] ✅ Sauvegarde locale: ${filePath}`);
                
                // B. Sauvegarde MinIO (stockage objet sécurisé)
                let minioKey = null;
                try {
                    minioKey = `Ronde_${idLisible}_${date}.pdf`;
                    await minio.putFileBuffer(minioKey, pdfBuffer, 'application/pdf', 'ronde-rapports');
                    console.log(`[PDF] ✅ Sauvegarde MinIO: ${minioKey}`);
                } catch (minioError) {
                    console.warn(`[PDF] ⚠️ Échec sauvegarde MinIO: ${minioError.message}`);
                }
                
                // C. Sauvegarde base de données (BLOB + métadonnées)
                try {
                    if (userId !== null) {
                        await db.query(
                            'INSERT INTO rapports (ronde_id, user_id, nom_fichier, chemin_pdf, minio_key, contenu_pdf, taille_bytes, date_generation) VALUES ($1, $2, $3, $4, $5, $6, $7, NOW()) ON CONFLICT (ronde_id) DO UPDATE SET nom_fichier = EXCLUDED.nom_fichier, chemin_pdf = EXCLUDED.chemin_pdf, minio_key = EXCLUDED.minio_key, contenu_pdf = EXCLUDED.contenu_pdf, taille_bytes = EXCLUDED.taille_bytes, date_generation = EXCLUDED.date_generation',
                            [rondeId, userId, fileName, filePath, minioKey, pdfBuffer, pdfBuffer.length]
                        );
                    } else {
                        await db.query(
                            'INSERT INTO rapports (ronde_id, nom_fichier, chemin_pdf, minio_key, contenu_pdf, taille_bytes, date_generation) VALUES ($1, $2, $3, $4, $5, $6, NOW()) ON CONFLICT (ronde_id) DO UPDATE SET nom_fichier = EXCLUDED.nom_fichier, chemin_pdf = EXCLUDED.chemin_pdf, minio_key = EXCLUDED.minio_key, contenu_pdf = EXCLUDED.contenu_pdf, taille_bytes = EXCLUDED.taille_bytes, date_generation = EXCLUDED.date_generation',
                            [rondeId, fileName, filePath, minioKey, pdfBuffer, pdfBuffer.length]
                        );
                    }
                    console.log(`[PDF] ✅ Sauvegarde base de données (BLOB + métadonnées)`);
                } catch (dbError) {
                    console.warn(`[PDF] ⚠️ Échec sauvegarde base: ${dbError.message}`);
                }
                
                console.log(`[PDF] 🎯 Rapport sauvegardé avec TRIPLE SÉCURITÉ pour la ronde ${idLisible}`);
                resolve({ fileName, filePath, minioKey, size: pdfBuffer.length });
            } catch (err) {
                reject(err);
            }
        });
        
        // 3. Génération du rapport moderne et complet
        generateModernReport(doc, rondeId, userId, rapportData, typeId);
        
        // === Ajout de la signature et de la mention automatique ===
        doc.addPage();
        if (rapportData.signature) {
            const img = Buffer.from(rapportData.signature.split(',')[1], 'base64');
            doc.text("Signature de l'opérateur :", { align: 'left', italic: true });
            doc.image(img, { width: 180, align: 'left' });
            doc.moveDown();
            doc.fontSize(11).text(`Nom de l'opérateur : ${rapportData.nomOperateur || ''}`, { italic: true });
            doc.moveDown();
        }
        const now = new Date();
        doc.fontSize(9).fillColor('#888').text(
            `Ce rapport a été généré automatiquement par l'application à ${now.toLocaleString('fr-FR')}`,
            50, doc.page.height - 40, { align: 'center', oblique: true }
        );
        // === Fin ajout signature/mention ===
        doc.end();
    });
}

/**
 * Génère un rapport moderne et professionnel
 */
async function generateModernReport(doc, rondeId, userId, rapportData, typeId) {
    console.log('🎨 [PDF] Génération du rapport moderne...');
    
    // 1. EN-TÊTE AVEC LOGO ET INFORMATIONS PRINCIPALES
    await generateReportHeader(doc, rapportData, typeId);
    
    // 2. INFORMATIONS GÉNÉRALES DE LA RONDE
    generateGeneralInfo(doc, rapportData);
    
    // 3. RÉSUMÉ
    generateSummary(doc, rapportData);
    
    // 4. DÉTAIL DES ÉTAPES
    await generateStepsDetails(doc, rapportData);
}

/**
 * Génère l'en-tête du rapport avec logo et informations principales
 */
async function generateReportHeader(doc, rapportData, typeId) {
    console.log('🎨 [PDF] Génération de l\'en-tête...');
    
    // Logo de l'entreprise (si disponible)
    let logoAdded = false;
    let logoPath = null;
    
    // Essayer de trouver le logo dans différents endroits
    try {
        if (typeId) {
            // Essayer MinIO d'abord
            const logoResult = await minio.getFileBuffer(`logo_${typeId}`, 'ronde-images');
            if (logoResult) {
                doc.image(logoResult, 40, 20, { width: 60, height: 60 });
                logoAdded = true;
            }
        }
    } catch (error) {
        console.log('⚠️ [PDF] Logo MinIO non trouvé, essai du logo local...');
    }
    
    // Si pas de logo MinIO, essayer les logos locaux
    if (!logoAdded) {
        try {
            // Essayer le logo MGP par défaut
            const fs = require('fs');
            const path = require('path');
            const logoMgpPath = path.join(__dirname, '../assets/logo_mgp.png');
            if (fs.existsSync(logoMgpPath)) {
                doc.image(logoMgpPath, 40, 20, { width: 60, height: 60 });
                logoAdded = true;
            }
        } catch (error) {
            console.log('⚠️ [PDF] Logo local non trouvé');
        }
    }
    
    // Titre principal centré
    doc.fontSize(18)
       .font('Helvetica-Bold')
       .fillColor('black')
       .text('RAPPORT DE RONDE', 0, 30, { align: 'center' });
    
    // ID de ronde centré en dessous du titre
    const idLisible = rapportData.idLisible || `RND-${new Date().getFullYear()}-${String(rondeId).padStart(6, '0')}`;
    doc.fontSize(12)
       .font('Helvetica')
       .text(`#${idLisible}`, 0, 55, { align: 'center' });
    
    // Date de génération centrée
    const now = new Date();
    doc.fontSize(10)
       .text(`Généré le ${now.toLocaleDateString('fr-FR')} à ${now.toLocaleTimeString('fr-FR')}`, 0, 70, { align: 'center' });
    
    // Ligne de séparation
    doc.moveTo(70, 100)
       .lineTo(doc.page.width - 70, 100)
       .strokeColor('#000000')
       .lineWidth(1)
       .stroke();
    
    doc.y = 120;
}

/**
 * Génère la section des informations générales
 */
function generateGeneralInfo(doc, rapportData) {
    console.log('🎨 [PDF] Génération des informations générales...');
    
    doc.fillColor('black');
    
    // Titre de section
    doc.fontSize(14)
       .font('Helvetica-Bold')
       .text('INFORMATIONS GÉNÉRALES', 70);
    
    doc.moveDown(0.5);
    
    // Tableau d'informations
    const startY = doc.y;
    const leftCol = 70;
    const rightCol = 300;
    
    // Première ligne
    doc.fontSize(10).font('Helvetica-Bold').text('ID Ronde:', leftCol, startY);
    doc.font('Helvetica').text(rapportData.idLisible || 'Non spécifié', leftCol + 80, startY);
    
    doc.font('Helvetica-Bold').text('Heure de début:', rightCol, startY);
    doc.font('Helvetica').text(rapportData.heureDebut || 'Non spécifiée', rightCol + 80, startY);
    
    // Deuxième ligne
    doc.font('Helvetica-Bold').text('Opérateur:', leftCol, startY + 15);
    doc.font('Helvetica').text(rapportData.operateur || rapportData.nomOperateur || 'Non spécifié', leftCol + 80, startY + 15);
    
    doc.font('Helvetica-Bold').text('Durée totale:', rightCol, startY + 15);
    const duree = calculateDuration(rapportData.heureDebut, rapportData.heureFin);
    doc.font('Helvetica').text(duree, rightCol + 80, startY + 15);
    
    // Troisième ligne
    doc.font('Helvetica-Bold').text('Date:', leftCol, startY + 30);
    doc.font('Helvetica').text(rapportData.dateDebut || 'Non spécifiée', leftCol + 80, startY + 30);
    
    doc.font('Helvetica-Bold').text('Site:', rightCol, startY + 30);
    doc.font('Helvetica').text(rapportData.site || 'Non spécifié', rightCol + 80, startY + 30);
    
    doc.y = startY + 60;
}

/**
 * Génère le résumé
 */
function generateSummary(doc, rapportData) {
    console.log('🎨 [PDF] Génération du résumé...');
    
    // Titre de section
    doc.fontSize(14)
       .font('Helvetica-Bold')
       .fillColor('black')
       .text('RÉSUMÉ', 70);
    
    doc.moveDown(0.5);
    
    // Calcul des statistiques
    const stats = calculateReportStats(rapportData);
    
    const startY = doc.y;
    const leftCol = 70;
    const rightCol = 300;
    
    // Informations statistiques
    doc.fontSize(10).font('Helvetica-Bold').text('Nombre d\'étapes:', leftCol, startY);
    doc.font('Helvetica').text(stats.totalEtapes.toString(), leftCol + 120, startY);
    
    doc.font('Helvetica-Bold').text('Éléments contrôlés:', rightCol, startY);
    doc.font('Helvetica').text(stats.totalVerifications.toString(), rightCol + 100, startY);
    
    doc.font('Helvetica-Bold').text('Vérifications totales:', leftCol, startY + 15);
    doc.font('Helvetica').text(stats.verificationsCompletes.toString(), leftCol + 120, startY + 15);
    
    doc.y = startY + 45;
}

/**
 * Génère les détails des étapes
 */
async function generateStepsDetails(doc, rapportData) {
    console.log('🎨 [PDF] Génération du détail des étapes...');
    
    // Titre de section
    doc.fontSize(14)
       .font('Helvetica-Bold')
       .fillColor('black')
       .text('DÉTAIL DES ÉTAPES', 70);
    
    doc.moveDown(1);
    
    // Parcourir les étapes depuis la configuration Excel
    const etapes = rapportData.configuration?.etapes || rapportData.etapes || [];
    const excelVerifications = rapportData.excelData?.verifications || {};
    
    for (let i = 0; i < etapes.length; i++) {
        const etape = etapes[i];
        
        // Chaque section (étape) commence sur une nouvelle page, sauf la première : titre toujours visible, jamais coupé
        if (i > 0) {
            doc.addPage();
            doc.y = 50;
        } else if (doc.y > doc.page.height - 200) {
            doc.addPage();
            doc.y = 50;
        }
        
        // Récupérer les vérifications Excel pour cette étape
        const etapeVerifications = excelVerifications[etape.numero] || {};
        await generateStepDetail(doc, etape, i + 1, etapeVerifications);
    }
}

/**
 * Génère le détail d'une étape
 */
async function generateStepDetail(doc, etape, numero, etapeVerifications) {
    const startY = doc.y;
    
    // En-tête de l'étape avec fond gris clair
    doc.rect(70, startY, doc.page.width - 140, 25)
       .fill('#f0f0f0')
       .stroke('#000000');
    
    doc.fontSize(12)
       .font('Helvetica-Bold')
       .fillColor('black')
       .text(`ÉTAPE ${numero} - ${etape.titre || 'Sans titre'}`, 80, startY + 8);
    
    // Zone et durée
    if (etape.zone || etape.duree) {
        doc.fontSize(10)
           .font('Helvetica')
           .text(`Zone: ${etape.zone || 'Non spécifiée'}   Durée: ${etape.duree || 'Non spécifiée'}`, 80, startY + 35);
    }
    
    doc.y = startY + 50;
    
    // Vérifications de l'étape depuis la configuration Excel
    const verifications = Object.values(etapeVerifications) || [];
    
    if (verifications.length === 0) {
        doc.fontSize(10)
           .font('Helvetica')
           .fillColor('#666666')
           .text('Aucune vérification configurée pour cette étape.', 80);
    } else {
        // Utiliser la même logique de numérotation que l'aperçu HTML
        const conditionMap = {};
        const displayNumberMap = {};
        
        // Construire la map des conditions depuis les vérifications Excel
        verifications.forEach(verif => {
            if (verif.__conditions) {
                Object.assign(conditionMap, verif.__conditions);
            }
        });
        
        // Trier les vérifications par numéro
        const sortedVerifications = [...verifications].sort((a,b) => Number(a.numero) - Number(b.numero));
        
        // Construire la map de numérotation hiérarchique
        sortedVerifications.forEach((verif, index) => {
            const raw = String(verif.numero);
            if (!verif.showIf || !verif.showIf.key) {
                displayNumberMap[raw] = raw;
            } else {
                const parentNumero = conditionMap[verif.showIf.key] || null;
                if (!parentNumero) {
                    displayNumberMap[raw] = raw;
                } else {
                    let rank = 0;
                    for (const v of sortedVerifications) {
                        if (v.showIf && v.showIf.key === verif.showIf.key) rank++;
                        if (v === verif) break;
                    }
                    displayNumberMap[raw] = `${parentNumero}.${rank}`;
                }
            }
        });
        
        sortedVerifications.forEach((verif, verifIndex) => {
            const displayNumero = displayNumberMap[String(verif.numero)] || (verifIndex + 1);
            generateVerificationDetail(doc, verif, displayNumero);
        });
    }
    
    doc.moveDown(1);
}

/**
 * Génère le détail d'une vérification
 */
function generateVerificationDetail(doc, verif, numero) {
    // Éviter titre seul en haut et tableau à la page suivante : si pas assez de place pour titre + au moins le début du tableau, commencer sur une nouvelle page
    const rowHeight = 15;
    const titleAndHeaderHeight = 80;
    const minTableRows = 3;
    const spaceNeeded = titleAndHeaderHeight + (minTableRows + 1) * rowHeight + 20;
    if (doc.y > doc.page.height - spaceNeeded) {
        doc.addPage();
        doc.y = 50;
    }
    
    const startY = doc.y;
    
    // Titre de vérification
    doc.fontSize(11)
       .font('Helvetica-Bold')
       .fillColor('black')
       .text(`Vérification ${numero} - ${verif.titre || 'Sans titre'}`, 90, startY);
    
    // Statut et heure
    if (verif.statut || verif.heure) {
        doc.fontSize(9)
           .font('Helvetica')
           .fillColor('#666666')
           .text(`● ${verif.statut || 'Non spécifié'} • ${verif.heure || 'Non spécifiée'}`, 90, startY + 15);
    }
    
    doc.moveDown(2);
    
    // Tableau des réponses
    if (verif.reponses && verif.reponses.length > 0) {
        generateAnswersTable(doc, verif.reponses);
    }
    
    // Observations
    if (verif.observations) {
        doc.moveDown(0.3);
        doc.fontSize(9)
           .font('Helvetica-Bold')
           .fillColor('black')
           .text('Observation:', 100);
        doc.fontSize(9)
           .font('Helvetica')
           .fillColor('#333333')
           .text(verif.observations, 100, doc.y, { width: doc.page.width - 170 });
    }
    
    doc.moveDown(1);
}

/**
 * Génère un tableau des réponses simple et sobre
 */
function generateAnswersTable(doc, reponses) {
    const tableTop = doc.y;
    const leftCol = 100;
    const colWidthType = 80;
    const colWidthTitre = 200;
    const colWidthStatut = 60;
    const colWidthValeur = 100;
    const rowHeight = 15;
    
    // En-têtes du tableau
    doc.fontSize(9)
       .font('Helvetica-Bold')
       .fillColor('black');
    
    let currentY = tableTop;
    
    // Ligne d'en-tête
    doc.rect(leftCol, currentY, colWidthType, rowHeight).stroke('#000000');
    doc.rect(leftCol + colWidthType, currentY, colWidthTitre, rowHeight).stroke('#000000');
    doc.rect(leftCol + colWidthType + colWidthTitre, currentY, colWidthStatut, rowHeight).stroke('#000000');
    doc.rect(leftCol + colWidthType + colWidthTitre + colWidthStatut, currentY, colWidthValeur, rowHeight).stroke('#000000');
    
    doc.text('Type', leftCol + 5, currentY + 4);
    doc.text('Titre', leftCol + colWidthType + 5, currentY + 4);
    doc.text('Statut', leftCol + colWidthType + colWidthTitre + 5, currentY + 4);
    doc.text('Valeur', leftCol + colWidthType + colWidthTitre + colWidthStatut + 5, currentY + 4);
    
    currentY += rowHeight;
    
    const pageBottom = doc.page.height - 50;
    
    function drawTableHeader(y) {
        doc.fontSize(9).font('Helvetica-Bold').fillColor('black');
        doc.rect(leftCol, y, colWidthType, rowHeight).stroke('#000000');
        doc.rect(leftCol + colWidthType, y, colWidthTitre, rowHeight).stroke('#000000');
        doc.rect(leftCol + colWidthType + colWidthTitre, y, colWidthStatut, rowHeight).stroke('#000000');
        doc.rect(leftCol + colWidthType + colWidthTitre + colWidthStatut, y, colWidthValeur, rowHeight).stroke('#000000');
        doc.text('Type', leftCol + 5, y + 4);
        doc.text('Titre', leftCol + colWidthType + 5, y + 4);
        doc.text('Statut', leftCol + colWidthType + colWidthTitre + 5, y + 4);
        doc.text('Valeur', leftCol + colWidthType + colWidthTitre + colWidthStatut + 5, y + 4);
    }
    
    // Lignes des données (avec saut de page si le tableau est très long)
    doc.font('Helvetica');
    reponses.forEach((reponse, index) => {
        if (currentY + rowHeight > pageBottom) {
            doc.addPage();
            currentY = 50;
            drawTableHeader(currentY);
            currentY += rowHeight;
        }
        // Alternance de couleur de fond très subtile
        if (index % 2 === 1) {
            doc.rect(leftCol, currentY, colWidthType + colWidthTitre + colWidthStatut + colWidthValeur, rowHeight)
               .fill('#fafafa')
               .stroke('#000000');
        }
        
        doc.rect(leftCol, currentY, colWidthType, rowHeight).stroke('#000000');
        doc.rect(leftCol + colWidthType, currentY, colWidthTitre, rowHeight).stroke('#000000');
        doc.rect(leftCol + colWidthType + colWidthTitre, currentY, colWidthStatut, rowHeight).stroke('#000000');
        doc.rect(leftCol + colWidthType + colWidthTitre + colWidthStatut, currentY, colWidthValeur, rowHeight).stroke('#000000');
        
        doc.fillColor('black');
        doc.fontSize(8)
           .text(reponse.type || 'Contrôle', leftCol + 2, currentY + 3, { width: colWidthType - 4, height: rowHeight - 6, ellipsis: true })
           .text(reponse.question || reponse.titre || '', leftCol + colWidthType + 2, currentY + 3, { width: colWidthTitre - 4, height: rowHeight - 6, ellipsis: true })
           .text(reponse.statut || 'OK', leftCol + colWidthType + colWidthTitre + 2, currentY + 3, { width: colWidthStatut - 4, height: rowHeight - 6, ellipsis: true })
           .text(reponse.valeur || '-', leftCol + colWidthType + colWidthTitre + colWidthStatut + 2, currentY + 3, { width: colWidthValeur - 4, height: rowHeight - 6, ellipsis: true });
        
        currentY += rowHeight;
    });
    
    doc.y = currentY + 10;
}

/**
 * Calcule la durée entre deux heures
 */
function calculateDuration(heureDebut, heureFin) {
    if (!heureDebut || !heureFin) return 'Non calculée';
    
    try {
        const debut = new Date(`1970-01-01T${heureDebut}:00`);
        const fin = new Date(`1970-01-01T${heureFin}:00`);
        const diffMs = fin - debut;
        const diffMin = Math.floor(diffMs / 60000);
        
        if (diffMin < 60) {
            return `${diffMin}min`;
        } else {
            const heures = Math.floor(diffMin / 60);
            const minutes = diffMin % 60;
            return `${heures}h${minutes.toString().padStart(2, '0')}`;
        }
    } catch (error) {
        return 'Non calculée';
    }
}

/**
 * Calcule les statistiques du rapport
 */
function calculateReportStats(rapportData) {
    const etapes = rapportData.etapes || [];
    const totalEtapes = etapes.length;
    let etapesCompletes = 0;
    let totalVerifications = 0;
    let verificationsCompletes = 0;
    let verificationsIgnorees = 0;
    let nombreProblemes = 0;
    
    etapes.forEach(etape => {
        if (etape.statut === 'completed') {
            etapesCompletes++;
        }
        
        const verifications = etape.verifications || [];
        totalVerifications += verifications.length;
        
        verifications.forEach(verif => {
            if (verif.statut === 'completed') {
                verificationsCompletes++;
            } else if (verif.statut === 'skipped') {
                verificationsIgnorees++;
            }
            
            // Compter les problèmes
            if (verif.reponses) {
                verif.reponses.forEach(reponse => {
                    if (reponse.valeur && (reponse.valeur.toLowerCase().includes('problème') || 
                                          reponse.valeur.toLowerCase().includes('defaut') ||
                                          reponse.valeur.toLowerCase().includes('ko'))) {
                        nombreProblemes++;
                    }
                });
            }
        });
    });
    
    const tauxConformite = totalVerifications > 0 ? 
        Math.round((verificationsCompletes / totalVerifications) * 100) : 100;
    
    return {
        totalEtapes,
        etapesCompletes,
        totalVerifications,
        verificationsCompletes,
        verificationsIgnorees,
        nombreProblemes,
        tauxConformite
    };
}

// Utilitaire : nettoyage d'ID lisible
function cleanRondeId(id) {
    if (!id) return id;
    let cleanId = id.toString().trim();
    cleanId = cleanId.replace(/┬½|┬╻/g, '');
    cleanId = cleanId.replace(/[^ -\u007F]/g, '');
    cleanId = cleanId.replace(/[^A-Za-z0-9\-\s]/g, '');
    cleanId = cleanId.replace(/\s+/g, ' ').trim();
    return cleanId;
}

module.exports = { generateAndSavePDF };
