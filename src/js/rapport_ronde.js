const { ipcRenderer } = require('electron');
const XLSX = require('xlsx');

// === Vérification et rechargement de l'ID numérique de la ronde ===
console.log('[DEBUG][RAPPORT] Valeur initiale window.numericRondeId:', window.numericRondeId);
console.log('[DEBUG][RAPPORT] Valeur initiale localStorage.numericRondeId:', localStorage.getItem('numericRondeId'));
if (!window.numericRondeId) {
    window.numericRondeId = localStorage.getItem('numericRondeId');
    console.log('[DEBUG][RAPPORT] ID numérique rechargé depuis localStorage:', window.numericRondeId);
}
if (!window.numericRondeId) {
    alert("Erreur critique : impossible de récupérer l'ID numérique de la ronde pour le rapport. Veuillez revenir à l'accueil et recommencer la ronde.");
}

// ========================================
// RAPPORT SIMPLIFIÉ - FONCTIONS UTILITAIRES
// ========================================

console.log('[RAPPORT JS] Chargement du module rapport simplifié');

// Fonction pour charger les données Excel depuis un buffer (conservée pour compatibilité)
async function loadExcelDataFromBuffer(bufferString) {
    try {
        console.log('📋 [EXCEL] Chargement des données depuis le buffer...');

        // Décoder le buffer base64
        const buffer = Buffer.from(bufferString, 'base64');

        // Lire le fichier Excel
        const workbook = XLSX.read(buffer, { type: 'buffer' });

        console.log('📋 [EXCEL] Fichier Excel lu, feuilles:', workbook.SheetNames);

        // Initialiser la structure
        const structure = {
            etapes: [],
            verifications: {}
        };

        // Traiter chaque feuille comme une étape
        workbook.SheetNames.forEach((sheetName, index) => {
            const sheet = workbook.Sheets[sheetName];
            const data = XLSX.utils.sheet_to_json(sheet, { header: 1 });

            console.log(`📋 [EXCEL] Traitement feuille "${sheetName}":`, data.length, 'lignes');

            // Ajouter l'étape
            const etapeNum = index + 1;
            structure.etapes.push({
                numero: etapeNum,
                titre: sheetName,
                nom: sheetName
            });

            // Traiter les vérifications
            structure.verifications[etapeNum] = {};

            let verifNum = 1;
            let currentVerif = {
                questionsList: []
            };

            // Analyser les données ligne par ligne
            for (let i = 0; i < data.length; i++) {
                const row = data[i];
                if (!row || row.length === 0) continue;

                const cellValue = row[0];
                if (!cellValue) continue;

                // Détecter une nouvelle vérification
                if (cellValue.toString().toLowerCase().includes('vérification') ||
                    cellValue.toString().toLowerCase().includes('controle') ||
                    cellValue.toString().toLowerCase().includes('mesure')) {

                    // Sauvegarder la vérification précédente
                    if (currentVerif.questionsList.length > 0) {
                        structure.verifications[etapeNum][verifNum] = { ...currentVerif };
                        verifNum++;
                    }

                    // Nouvelle vérification
                    currentVerif = {
                        questionsList: []
                    };
                }

                // Ajouter comme question si c'est une ligne avec du contenu
                if (row.length >= 2) {
                    const titre = cellValue.toString().trim();
                    const type = row[1] ? row[1].toString().trim() : 'text';

                    if (titre && !titre.toLowerCase().includes('vérification')) {
                        currentVerif.questionsList.push({
                            titre: titre,
                            type: type
                        });
                    }
                }
            }

            // Sauvegarder la dernière vérification
            if (currentVerif.questionsList.length > 0) {
                structure.verifications[etapeNum][verifNum] = currentVerif;
            }

            console.log(`📋 [EXCEL] Étape ${etapeNum} "${sheetName}": ${Object.keys(structure.verifications[etapeNum]).length} vérifications`);
        });

        console.log('📋 [EXCEL] Structure finale:', structure);
        return structure;

    } catch (error) {
        console.error('❌ [EXCEL] Erreur chargement:', error);
        throw error;
    }
}

// ========================================
// FONCTIONS TEMPORAIREMENT DÉSACTIVÉES
// ========================================

// Les fonctions suivantes sont temporairement désactivées pour le rapport simplifié
// Elles seront réactivées quand on développera la section détail des étapes

/*
// Palette générique pour statuts dynamiques
const synthesePalette = [
  { bg: "#e0f7fa", txt: "#00796b", icon: "●" },
  { bg: "#e3eafc", txt: "#1e40af", icon: "■" },
  { bg: "#ffe0e0", txt: "#b71c1c", icon: "◆" },
  { bg: "#fff3cd", txt: "#856404", icon: "▲" },
  { bg: "#e0e0e0", txt: "#888",   icon: "⬤" },
  { bg: "#f3e5f5", txt: "#6a1b9a", icon: "★" }
];
const syntheseStatutMap = {};
let synthesePaletteIdx = 0;

function getSyntheseStyle(statut) {
  if (!syntheseStatutMap[statut]) {
    syntheseStatutMap[statut] = synthesePalette[synthesePaletteIdx % synthesePalette.length];
    synthesePaletteIdx++;
  }
  return syntheseStatutMap[statut];
}

// Variable globale pour stocker la structure des questions du fichier Excel
let excelVerifStructure = {};

async function generateSynthese(rondeId, etapesData, verificationsData) {
    console.log('🎨 [DÉSACTIVÉ] Génération de la synthèse temporairement désactivée');
    console.log('📋 [INFO] Utilisation du rapport simplifié uniquement');
}

function calculateStats(rondeId, etapesData, verificationsData) {
    console.log('📊 Calcul des statistiques...');
    let totalVerifications = 0;
    let completedVerifications = 0;
    let skippedVerifications = 0;
    let problemVerifications = 0;
    
    etapesData.forEach(etape => {
        const etapeVerifs = verificationsData[etape.numero] || {};
        totalVerifications += Object.keys(etapeVerifs).length;
        
        Object.values(etapeVerifs).forEach(verif => {
            if (verif.status === 'completed' || verif.status === 'skipped' || verif.status === 'Skip') {
                completedVerifications++;
            }
            if (verif.status === 'skipped' || verif.status === 'Skip') {
                skippedVerifications++;
            }
            // Détecter les problèmes dans les réponses
            if (verif.dynamicAnswers) {
                Object.values(verif.dynamicAnswers).forEach(answer => {
                    if (answer.valeur === 'problem' || answer.valeur === 'Problème' || answer.valeur === 'KO') {
                        problemVerifications++;
                    }
                });
            }
        });
    });
    
    const progressPercent = totalVerifications > 0 ? Math.round((completedVerifications / totalVerifications) * 100) : 0;
    
    return {
        totalVerifications,
        completedVerifications,
        skippedVerifications,
        problemVerifications,
        progressPercent
    };
}

function calculateProgression(etapesData, verificationsData) {
    let totalVerifs = 0;
    let completedVerifs = 0;
    etapesData.forEach(etape => {
        const etapeVerifs = verificationsData[etape.numero] || {};
        totalVerifs += Object.keys(etapeVerifs).length;
        completedVerifs += Object.values(etapeVerifs).filter(v => v.status === 'completed' || v.status === 'skipped' || v.status === 'Skip').length;
    });
    return totalVerifs > 0 ? Math.round((completedVerifs / totalVerifs) * 100) : 0;
}

function updateSidebar(etapesData, stats, verificationsData) {
    console.log('📋 Mise à jour de la sidebar...');
    // Progress bar
    const progressFill = document.querySelector('.progress-fill');
    const progressPercentage = document.getElementById('progressPercentage');
    const progressPercent = calculateProgression(etapesData, verificationsData);
    if (progressFill) {
        progressFill.style.width = progressPercent + '%';
        progressFill.style.backgroundColor = progressPercent === 100 ? '#27ae60' : '#2563eb';
    }
    
    // Calculer le nombre total de vérifications et celles terminées
    let totalVerifs = 0;
    let completedVerifs = 0;
    etapesData.forEach(etape => {
        const etapeVerifs = verificationsData[etape.numero] || {};
        totalVerifs += Object.keys(etapeVerifs).length;
        completedVerifs += Object.values(etapeVerifs).filter(v => v.status === 'completed' || v.status === 'skipped' || v.status === 'Skip').length;
    });
    
    if (progressPercentage) {
        progressPercentage.textContent = `${completedVerifs}/${totalVerifs} vérifications (${progressPercent}%)`;
    }
    
    // Steps list
    const stepsList = document.querySelector('.steps-list');
    if (!stepsList) return;
    stepsList.innerHTML = '';
    
    etapesData.forEach(etape => {
        // Calcul dynamique du nombre de vérifications et réalisées
        const etapeVerifs = verificationsData ? (verificationsData[etape.numero] || {}) : {};
        const verifKeys = Object.keys(etapeVerifs);
        const totalVerifs = verifKeys.length;
        let doneVerifs = 0;
        let skippedVerifs = 0;
        
        verifKeys.forEach(verifKey => {
            const data = etapeVerifs[verifKey];
            if (data && (data.status === 'completed' || data.status === 'skipped' || data.status === 'Skip')) {
                doneVerifs++;
            }
            if (data && (data.status === 'skipped' || data.status === 'Skip')) {
                skippedVerifs++;
            }
        });
        
        // Création de la carte
        const stepCard = document.createElement('div');
        stepCard.className = 'step-card';
        
        let statusIcon = '✓';
        let statusColor = '#4CAF50';
        
        if (totalVerifs === 0) {
            statusIcon = '⊘';
            statusColor = '#9E9E9E';
        } else if (doneVerifs === 0) {
            statusIcon = '⊘';
            statusColor = '#9E9E9E';
        } else if (skippedVerifs === totalVerifs && totalVerifs > 0) {
            // Toutes les vérifications sont skipées
            statusIcon = '⏭';
            statusColor = '#FF9800';
        } else if (skippedVerifs > 0 && skippedVerifs === doneVerifs) {
            // Toutes les vérifications terminées sont en fait skipées
            statusIcon = '⏭';
            statusColor = '#FF9800';
        } else if (skippedVerifs > 0) {
            // Certaines vérifications sont skipées mais pas toutes
            statusIcon = '✓';
            statusColor = '#4CAF50';
        }
        
        // DEBUG : Afficher les détails pour chaque étape
        console.log(`[DEBUG RAPPORT] Étape ${etape.numero}: totalVerifs=${totalVerifs}, doneVerifs=${doneVerifs}, skippedVerifs=${skippedVerifs}, statusIcon=${statusIcon}, statusColor=${statusColor}`);
        
        stepCard.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;">
                <div>${etape.titre || `Étape ${etape.numero}`}</div>
                <div style="color:${statusColor};font-weight:bold;">${statusIcon}</div>
            </div>
            <div style="font-size:12px;color:#666;">
                ${doneVerifs}/${totalVerifs} vérifications
                ${skippedVerifs > 0 ? `(${skippedVerifs} ignorée${skippedVerifs > 1 ? 's' : ''})` : ''}
            </div>
        `;
        
        stepsList.appendChild(stepCard);
    });
}

async function generateEtapesSummary(rondeId, etapesData, verificationsData, stats) {
    console.log('📋 [DÉSACTIVÉ] Génération du résumé des étapes temporairement désactivée');
}

function buildQuestionsMapping(etapeNumero, verifNumero, excelVerifStructure, questionStructure, data) {
    console.log('📋 [DÉSACTIVÉ] Mapping des questions temporairement désactivé');
    return {};
    }
*/

// ========================================
// FONCTIONS ACTIVES POUR LE RAPPORT SIMPLIFIÉ
// ========================================

// Fonction pour calculer la durée de la ronde
function calculateRoundDuration(startTime, endTime) {
    try {
        if (!startTime || !endTime) return '--h --min';

        const start = new Date(`1970-01-01T${startTime}:00`);
        const end = new Date(`1970-01-01T${endTime}:00`);

        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
            return '--h --min';
        }

        const diffMs = end.getTime() - start.getTime();
        const diffMinutes = Math.floor(diffMs / (1000 * 60));

        if (diffMinutes < 0) return '--h --min';

        const hours = Math.floor(diffMinutes / 60);
        const minutes = diffMinutes % 60;

        return `${hours}h ${minutes}min`;
    } catch (error) {
        console.warn('Erreur calcul durée:', error);
        return '--h --min';
    }
}

// Fonction pour compter les photos
function countPhotos(rondeId) {
    try {
        let totalPhotos = 0;

        // Compter depuis localStorage
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key.startsWith(`verification-${rondeId}-`)) {
                try {
                    const data = JSON.parse(localStorage.getItem(key));
                    if (data.photos && Array.isArray(data.photos)) {
                        totalPhotos += data.photos.length;
                    }
                } catch (e) {
                    // Ignorer les erreurs de parsing
                }
            }
        }

        return totalPhotos;
    } catch (error) {
        console.warn('Erreur comptage photos:', error);
        return 0;
    }
}

// Fonction d'initialisation pour le rapport simplifié
function initSimplifiedReport() {
    console.log('[RAPPORT JS] Initialisation du rapport simplifié');

    // Gestion de l'envoi par mail manuel
    const sendEmailBtn = document.getElementById('sendEmailBtn');
    if (sendEmailBtn) {
        sendEmailBtn.addEventListener('click', async () => {
            const rondeId = window.currentRondeData?.id_lisible || window.currentRondeData?.id ||
                localStorage.getItem('rondeActuelleIdLisible') ||
                localStorage.getItem('rondeActuelleId');

            if (!rondeId) {
                alert("Impossible de trouver l'ID de la ronde pour l'envoi.");
                return;
            }

            sendEmailBtn.disabled = true;
            sendEmailBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Envoi...';

            try {
                const result = await window.electron.invoke('enqueue-email-action', {
                    ronde_id: rondeId,
                    type: 'RONDE_REPORT'
                });

                if (result.success) {
                    alert("L'envoi du rapport a été ajouté à la file d'attente.");
                } else {
                    alert("Erreur lors de l'envoi: " + result.error);
                }
            } catch (err) {
                console.error('[EMAIL] Erreur click:', err);
                alert("Erreur de communication avec le serveur.");
            } finally {
                sendEmailBtn.disabled = false;
                sendEmailBtn.innerHTML = '<i class="fas fa-envelope"></i> Envoyer par mail';
            }
        });
    }

    // LIRE LE PARAMÈTRE rondeId DE L'URL
    const urlParams = new URLSearchParams(window.location.search);
    const rondeIdFromUrl = urlParams.get('rondeId');

    console.log('[RAPPORT JS] Paramètres URL:', {
        rondeIdFromUrl: rondeIdFromUrl,
        allParams: Object.fromEntries(urlParams.entries())
    });

    // PRIORITÉ : rondeId de l'URL, puis localStorage
    const rondeId = rondeIdFromUrl ||
        localStorage.getItem('rondeActuelleId') ||
        localStorage.getItem('rondeActuelleIdLisible') ||
        'A-0001';

    console.log('[RAPPORT JS] ID de ronde utilisé:', rondeId);

    // Si on a un rondeId de l'URL, le sauvegarder dans localStorage
    if (rondeIdFromUrl) {
        localStorage.setItem('rondeActuelleIdLisible', rondeIdFromUrl);
        console.log('[RAPPORT JS] ID de ronde sauvegardé dans localStorage:', rondeIdFromUrl);
    }

    // Charger les données spécifiques à cette ronde depuis la base de données
    if (window.electron && window.electron.invoke && rondeId) {
        console.log('[RAPPORT JS] Chargement des données de la ronde depuis la base de données:', rondeId);

        window.electron.invoke('get-ronde-pour-rapport', rondeId)
            .then(result => {
                if (result && result.success && result.ronde) {
                    console.log('[RAPPORT JS] Données de la ronde récupérées:', result.ronde);

                    // NOUVEAU : Stocker les données de la ronde pour le rapport HTML
                    window.currentRondeData = result.ronde;
                    console.log('[RAPPORT JS] Données de la ronde stockées dans window.currentRondeData');

                    // Mettre à jour les informations de la ronde
                    updateRondeInfo(result.ronde);

                    // Mettre à jour la durée de la ronde
                    const heureDebut = result.ronde.heure_debut || result.ronde.heureDebut ||
                        localStorage.getItem('rondeActuelleHeureDebut') ||
                        localStorage.getItem('rondeHeureDebut') ||
                        localStorage.getItem('heureDebut') ||
                        localStorage.getItem('startTime');

                    const heureFin = result.ronde.heure_fin || result.ronde.heureFin ||
                        localStorage.getItem('rondeActuelleHeureFin') ||
                        localStorage.getItem('rondeHeureFin') ||
                        localStorage.getItem('heureFin') ||
                        localStorage.getItem('endTime') ||
                        new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

                    const dureeElement = document.getElementById('duree-ronde');
                    if (dureeElement) {
                        dureeElement.textContent = calculateRoundDuration(heureDebut, heureFin);
                    }

                    // Mettre à jour le nombre de photos
                    const photosElement = document.getElementById('photos-count');
                    if (photosElement) {
                        photosElement.textContent = countPhotos(rondeId);
                    }

                } else {
                    console.error('[RAPPORT JS] Erreur lors du chargement des données de la ronde:', result?.error);
                    // Fallback vers les données localStorage
                    updateFromLocalStorage(rondeId);
                }
            })
            .catch(error => {
                console.error('[RAPPORT JS] Erreur lors du chargement des données de la ronde:', error);
                // Fallback vers les données localStorage
                updateFromLocalStorage(rondeId);
            });
    } else {
        console.log('[RAPPORT JS] Utilisation des données localStorage pour la ronde:', rondeId);
        updateFromLocalStorage(rondeId);
    }

    console.log('[RAPPORT JS] Rapport simplifié initialisé');
}

// Fonction pour mettre à jour les informations de la ronde
function updateRondeInfo(rondeData) {
    console.log('[RAPPORT JS] Mise à jour des informations de la ronde:', rondeData);

    // Mettre à jour le titre de la page
    const titleElement = document.getElementById('ronde-title');
    if (titleElement) {
        titleElement.textContent = `Rapport de la ronde ${rondeData.id_lisible || rondeData.id}`;
    }

    // Mettre à jour le type de ronde
    const typeElement = document.getElementById('ronde-type');
    if (typeElement && rondeData.type_nom) {
        typeElement.textContent = rondeData.type_nom;
    }

    // Mettre à jour la date de début
    const dateElement = document.getElementById('ronde-date');
    if (dateElement && rondeData.date_debut) {
        // Utiliser la fonction formatDateTime avec timezone France
        const options = {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            // timeZone supprimé pour utiliser l'heure locale
        };
        dateElement.textContent = new Date(rondeData.date_debut).toLocaleString('fr-FR', options);
    }

    // Mettre à jour la progression
    const progressionElement = document.getElementById('ronde-progression');
    if (progressionElement && rondeData.progression !== undefined) {
        progressionElement.textContent = `${rondeData.progression}%`;
    }

    // Mettre à jour le statut
    const statutElement = document.getElementById('ronde-statut');
    if (statutElement) {
        if (rondeData.rapport_valide === true || rondeData.rapport_valide === 'true') {
            statutElement.textContent = 'Validé';
            statutElement.className = 'statut-validé';
        } else if (rondeData.progression === 100) {
            statutElement.textContent = 'Terminé (non validé)';
            statutElement.className = 'statut-terminé';
        } else {
            statutElement.textContent = 'En cours';
            statutElement.className = 'statut-encours';
        }
    }
}

// Fonction de fallback pour utiliser les données localStorage
function updateFromLocalStorage(rondeId) {
    console.log('[RAPPORT JS] Utilisation des données localStorage pour:', rondeId);

    // Mettre à jour la durée de la ronde
    const heureDebut = localStorage.getItem('rondeActuelleHeureDebut') ||
        localStorage.getItem('rondeHeureDebut') ||
        localStorage.getItem('heureDebut') ||
        localStorage.getItem('startTime');

    const heureFin = localStorage.getItem('rondeActuelleHeureFin') ||
        localStorage.getItem('rondeHeureFin') ||
        localStorage.getItem('heureFin') ||
        localStorage.getItem('endTime') ||
        new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    const dureeElement = document.getElementById('duree-ronde');
    if (dureeElement) {
        dureeElement.textContent = calculateRoundDuration(heureDebut, heureFin);
    }

    // Mettre à jour le nombre de photos
    const photosElement = document.getElementById('photos-count');
    if (photosElement) {
        photosElement.textContent = countPhotos(rondeId);
    }
}

// Initialiser quand le DOM est prêt
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSimplifiedReport);
} else {
    initSimplifiedReport();
}

// Export pour compatibilité
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        loadExcelDataFromBuffer,
        calculateRoundDuration,
        countPhotos,
        initSimplifiedReport
    };
}

console.log('[RAPPORT JS] Module rapport simplifié chargé avec succès');

// Filtrage robuste des doublons dans le tableau des réponses
const normalize = str => (str || '').trim().toLowerCase();
const seenQuestions = new Set();
Object.entries(answers).forEach(([key, response], index) => {
    let type = 'Non défini';
    let question = key;
    let valeur = 'Non renseigné';
    if (response && typeof response === 'object') {
        type = response.type || 'Non défini';
        question = response.titre || response.title || response.question || key;
        valeur = response.valeur || response.value || response.answer || 'Non renseigné';
    } else if (typeof response === 'string') {
        valeur = response;
    }
    // Filtrage sur la question normalisée (trim + lowercase)
    const qNorm = normalize(question);
    if (seenQuestions.has(qNorm)) return;
    seenQuestions.add(qNorm);
    // ... génération de la ligne du tableau ...
});

