// Sandbox: retirer require, utiliser wrapper invoke
const invoke = (ch, ...args) => (window.electron && window.electron.invoke)
    ? window.electron.invoke(ch, ...args)
    : Promise.reject(new Error('API IPC indisponible'));
// Shim legacy variable names (certains blocs peuvent encore référencer ipcRenderer)
const ipcRenderer = { invoke: (...a) => invoke(...a), send: ()=>{} };
if (typeof window !== 'undefined' && !window.ipcRenderer) window.ipcRenderer = ipcRenderer;

// === UTILITAIRE DATES : Gestion fuseau horaire local (CORRECTION TIMEZONE) ===
function getLocalDateTime() {
    const now = new Date();
    // ✅ SOLUTION CORRIGÉE : Utiliser toISOString() et ajuster pour le fuseau local
    // Cela garantit que la date et l'heure sont cohérentes
    const localISO = new Date(now.getTime() - (now.getTimezoneOffset() * 60000)).toISOString();
    return localISO.slice(0, 19); // Format YYYY-MM-DDTHH:MM:SS
}

// Variables globales
let etapeNumero = null;
let verifNumero = null;
let startFresh = false; // Flag pour indiquer si on commence une nouvelle ronde vierge
/** Étape "Signature de fin de ronde" toujours en dernière (liée à toute la ronde, pas à une vérification) */
let isEtapeSignatureActive = false;
let etapesData = [];
let verificationsParEtape = {};
let verificationActuelle = null;
let cameraStream = null;
let capturedPhotoData = null;

// Fonction de validation des prérequis supprimée - toutes les étapes sont maintenant toujours accessibles

/**
 * Nettoie l'ID de ronde en supprimant les caractères invisibles et l'encodage
 * @param {string} id - ID de ronde potentiellement corrompu
 * @returns {string} ID nettoyé
 */
function cleanRondeId(id) {
    if (!id) return id;
    
    // Convertir en string et supprimer les espaces
    let cleanId = id.toString().trim();
    
    console.log(`🧹 [CLEAN] ID original brut: "${id}" (length: ${id.length})`);
    console.log(`🧹 [CLEAN] Codes de caractères:`, Array.from(id).map(c => `${c} (${c.charCodeAt(0)})`));
    
    // CORRECTION SPÉCIFIQUE : Supprimer les caractères problématiques ┬½ et ┬╗
    // Ces caractères ont les codes 194, 172, 189 et 194, 187, 187
    cleanId = cleanId.replace(/┬½/g, ''); // Supprimer ┬½
    cleanId = cleanId.replace(/┬╗/g, ''); // Supprimer ┬╗
    
    // Supprimer aussi les variations d'encodage UTF-8 mal interprétées
    cleanId = cleanId.replace(/\u00C2\u00AC\u00BD/g, ''); // ┬½ en UTF-8
    cleanId = cleanId.replace(/\u00C2\u00BB\u00BB/g, ''); // ┬╗ en UTF-8
    
    // Supprimer TOUS les caractères non-ASCII (> 127)
    cleanId = cleanId.replace(/[^\x00-\x7F]/g, '');
    
    // Supprimer les caractères de contrôle (0-31 et 127)
    cleanId = cleanId.replace(/[\x00-\x1F\x7F]/g, '');
    
    // Supprimer les caractères Unicode invisibles et de formatage
    cleanId = cleanId.replace(/[\u200B-\u200D\uFEFF\u00A0\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]/g, '');
    
    // Supprimer les guillemets et caractères spéciaux d'encodage
    cleanId = cleanId.replace(/[""''«»„‚‛‟]/g, '');
    
    // Garder SEULEMENT les lettres ASCII, chiffres et tirets
    cleanId = cleanId.replace(/[^A-Za-z0-9-]/g, '');
    
    console.log(`🧹 [CLEAN] ID nettoyé: "${cleanId}" (length: ${cleanId.length})`);
    
    // Vérification finale : s'assurer que l'ID a le bon format LETTRES-XXXX (1+ lettres)
    if (cleanId && !/^[A-Z]+-\d{4}$/.test(cleanId)) {
        console.warn(`⚠️ [CLEAN] ID nettoyé ne correspond pas au format attendu: "${cleanId}"`);
    }
    
    return cleanId;
}

/**
 * Nettoie et corrige l'ID de ronde dans localStorage
 */
function cleanLocalStorageRondeId() {
    const originalId = localStorage.getItem('rondeActuelleId');
    if (originalId) {
        const cleanedId = cleanRondeId(originalId);
        if (cleanedId !== originalId) {
            console.log(`🧹 [LOCALSTORAGE] Correction de l'ID: "${originalId}" -> "${cleanedId}"`);
            localStorage.setItem('rondeActuelleId', cleanedId);
            return cleanedId;
        }
    }
    return originalId;
}

// Initialisation fiable de l'ID de la ronde
cleanLocalStorageRondeId(); // Nettoyer d'abord le localStorage
let rondeId = cleanRondeId(window.rondeId || localStorage.getItem('rondeActuelleId'));
if (!rondeId) {
    alert("Erreur : impossible de retrouver l'identifiant de la ronde en cours.");
    throw new Error("ID de ronde manquant");
}
window.rondeId = rondeId; // Pour usage global

// Fonction pour réinitialiser le store depuis localStorage
async function reinitialiserStoreDepuisLocalStorage() {
    console.log('[STORE] Tentative de réinitialisation du store depuis localStorage...');
    
    try {
        // Récupérer les données de configuration
        const configRondeData = localStorage.getItem('rondeActuelleConfigData');
        const excelFromDB = localStorage.getItem('rondeActuelleExcelFromDB') === 'true';
        
        if (!configRondeData) {
            throw new Error('Aucune configuration de ronde trouvée dans localStorage');
        }

        // Initialiser le store
        if (!window.rondeStore) {
            window.rondeStore = new RondeStore();
        }

        if (excelFromDB) {
            // Si les données viennent de la base (parsing côté main), on peut les utiliser directement
            const parsedData = JSON.parse(configRondeData);
            window.rondeStore.loadParsedExcelData(parsedData);
            console.log('[STORE] Store réinitialisé avec les données parsées');
        } else {
            // Si c'est un fichier local, on utilise l'ancien système
            const excelPath = localStorage.getItem('rondeActuelleExcelPath');
            if (excelPath) {
                window.rondeStore.loadFromExcelFile(excelPath);
                console.log('[STORE] Store réinitialisé avec le fichier Excel');
            }
        }

        return true;
    } catch (error) {
        console.error('[STORE] Erreur lors de la réinitialisation:', error);
        return false;
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    console.log('[OPTIM VERIF] Page vérification chargée - mode optimisé');
    const startTime = performance.now();
    
    // Initialiser le flag de nouvelle ronde
    startFresh = localStorage.getItem('start_fresh') === 'true';
    console.log(`[INIT] startFresh = ${startFresh}`);
    
    // Récupérer les paramètres depuis l'URL
    const urlParams = new URLSearchParams(window.location.search);
    etapeNumero = parseInt(urlParams.get('etape')) || 1;
    verifNumero = parseInt(urlParams.get('verification')) || 0;
    const spaFromParam = urlParams.get('spa_from');
    if (urlParams.get('signature') === '1') {
        isEtapeSignatureActive = true;
        console.log('[OPTIM VERIF] Ouverture directe sur l’étape Signature de fin de ronde');
    }
    console.log(`[OPTIM VERIF] Vérification demandée: étape ${etapeNumero}, vérification ${verifNumero}`);
    
    // Note: Suppression de la validation d'accès ici - on laisse l'utilisateur voir toutes les étapes
    // La validation se fait uniquement sur le bouton "Commencer la vérification" dans etape.js
    // NOUVEAU : Gestion retour SPA depuis etape.html
    if (spaFromParam === 'etape') {
        console.log('🔄 [SPA CROSS] Retour depuis etape.html détecté');
        addSPACrossPageAnimationVerification();
        
        // Nettoyer l'URL
        const cleanUrl = new URL(window.location);
        cleanUrl.searchParams.delete('spa_from');
        window.history.replaceState({}, '', cleanUrl);
    }
    
    // ===== SUPPORT SPA NAVIGATION VÉRIFICATIONS =====
    // Gérer le bouton retour du navigateur pour navigation SPA
    window.addEventListener('popstate', (event) => {
        const urlParams = new URLSearchParams(window.location.search);
        const newEtape = parseInt(urlParams.get('etape')) || 1;
        const newVerif = parseInt(urlParams.get('verification')) || 0;
        
        console.log(`🚀 [SPA VERIF] Navigation arrière détectée vers ${newEtape}-${newVerif}`);
        naviguerVersVerificationOptimisee(newEtape, newVerif, { fromHistory: true });
    });
    
    // Récupérer l'ID de la ronde en cours
    rondeId = cleanRondeId(localStorage.getItem('rondeActuelleId'));
    
    // OPTIMISATION : Forcer la réinitialisation rapide du store AVANT le chargement
    if (!window.rondeStore || !window.rondeStore.isReady()) {
        console.log('[OPTIM VERIF] Pre-chargement du store...');
        await reinitialiserStoreDepuisLocalStorage();
    }
    
    // Charger les données (maintenant optimisé)
    await loadVerificationData();
    
    // Initialiser les événements
    initializeEventListeners();
    initCameraEvents();
    
    const endTime = performance.now();
    console.log(`[OPTIM VERIF] Page initialisée en ${Math.round(endTime - startTime)}ms`);

    // ... après le DOMContentLoaded ...
    const typeRondeLabel = document.getElementById('typeRondeLabel');
    if (typeRondeLabel) {
      let typeRonde = '';
      try {
        const typeObj = JSON.parse(localStorage.getItem('rondeActuelleType'));
        typeRonde = typeObj && typeObj.nom ? typeObj.nom : '';
      } catch (e) {}
      if (!typeRonde) {
        typeRonde = localStorage.getItem('rondeActuelleTypeId') || '';
      }
      // CORRECTION : Utiliser l'ID lisible (A-0001) au lieu de l'ID numérique
      let rondeId = localStorage.getItem('rondeActuelleIdLisible') || localStorage.getItem('rondeActuelleId') || '';
      if (rondeId) {
        typeRondeLabel.textContent = typeRonde ? `${typeRonde} #${rondeId}` : `#${rondeId}`;
      } else {
      typeRondeLabel.textContent = typeRonde || '';
      }
    }
});

// Fonction pour initialiser les écouteurs d'événements
function initializeEventListeners() {
    const saveVerificationBtn = document.getElementById('saveVerificationBtn');
    if (saveVerificationBtn) {
        saveVerificationBtn.addEventListener('click', async () => {
            if (validerVerificationComplete()) {
                // OPTIMISATION : Feedback visuel immédiat pour "Terminer la ronde"
                if (saveVerificationBtn.innerHTML.includes('Terminer la ronde')) {
                    console.log('🚀 [OPTIM] Finalisation de ronde détectée - feedback immédiat');
                    
                    // Feedback visuel instantané
                    saveVerificationBtn.disabled = true;
                    saveVerificationBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Finalisation...';
                    saveVerificationBtn.style.backgroundColor = '#f39c12';
                    
                    showStatusMessage('Finalisation de la ronde en cours...', 'info');
                }
                
                verificationActuelle.status = 'completed';
        await sauvegarderVerification();
        allerVerificationSuivante();
            }
             // sinon, le message d'erreur est déjà affiché par la validation
        });
    }

    const statusSkipBtn = document.getElementById('statusSkip');
    if (statusSkipBtn) {
        statusSkipBtn.addEventListener('click', () => {
        const observationText = document.getElementById('observationText')?.value;
            if (!observationText || observationText.trim() === '') {
                showStatusMessage("Veuillez saisir une raison dans les observations avant de passer cette vérification.", "warning");
            return;
        }
            skipVerification(); // Met à jour le statut et sauvegarde
            allerVerificationSuivante(); // Navigue
    });
    }

    // Boutons de retour
    const backToEtapeBtn = document.getElementById('backToEtapeBtn');
    if (backToEtapeBtn) {
        backToEtapeBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            console.log('🔄 [SPA CROSS] Navigation verification → etape demandée');
            
            // Confirmation avant de naviguer
            const confirmation = confirm(
                "Voulez-vous retourner à l'étape ?\n\n" +
                "✅ Votre progression sera automatiquement sauvegardée\n" +
                "🔄 Vous pourrez reprendre cette ronde depuis la page Historique\n" +
                "📊 Progression actuelle : " + calculateProgression(etapesData, verificationsParEtape) + "%"
            );
            
            if (confirmation) {
                console.log('🔄 [AUTO-SAVE] Sauvegarde avant retour à l\'étape...');
            
            // IMPORTANT : Collecter les données du formulaire AVANT de sauvegarder
            console.log('📝 [AUTO-SAVE] Collecte des données du formulaire...');
            collecterDonneesFormulaire();
            console.log('📝 [AUTO-SAVE] Données collectées:', verificationActuelle.dynamicAnswers);
            
            // Sauvegarde immédiate avant navigation
        await sauvegarderVerification();
                
                // Sauvegarde automatique de la ronde en cours
                await sauvegarderRondeEnCours();
            
            // NOUVEAU : Navigation SPA cross-page ultra-rapide
            await navigateToEtapeSPA(etapeNumero);
            }
    });
        }

    const backBtn = document.getElementById('backBtn');
    if (backBtn) {
        backBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            console.log('🔄 [SPA CROSS] Navigation arrière verification → etape');
            
            // Confirmation avant de naviguer
            const confirmation = confirm(
                "Voulez-vous retourner à l'étape ?\n\n" +
                "✅ Votre progression sera automatiquement sauvegardée\n" +
                "🔄 Vous pourrez reprendre cette ronde depuis la page Historique\n" +
                "📊 Progression actuelle : " + calculateProgression(etapesData, verificationsParEtape) + "%"
            );
            
            if (confirmation) {
                console.log('🔄 [AUTO-SAVE] Sauvegarde avant retour à l\'étape...');
            
            // IMPORTANT : Collecter les données du formulaire AVANT de sauvegarder
            console.log('📝 [AUTO-SAVE] Collecte des données du formulaire...');
            collecterDonneesFormulaire();
            console.log('📝 [AUTO-SAVE] Données collectées:', verificationActuelle.dynamicAnswers);
            
            // Sauvegarde simple avant de quitter
        await sauvegarderVerification();
                
                // Sauvegarde automatique de la ronde en cours
                await sauvegarderRondeEnCours();
            
            // Navigation SPA cross-page
            await navigateToEtapeSPA(etapeNumero);
            }
    });
    }

    const homeBtn = document.getElementById('homeBtn');
    if (homeBtn) {
        homeBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            
            // Confirmation avant de quitter
            const confirmation = confirm(
                "Êtes-vous sûr de vouloir quitter cette ronde ?\n\n" +
                "✅ Votre progression sera automatiquement sauvegardée\n" +
                "🔄 Vous pourrez reprendre cette ronde depuis la page Historique\n" +
                "📊 Progression actuelle : " + calculateProgression(etapesData, verificationsParEtape) + "%"
            );
            
            if (confirmation) {
                console.log('🔄 [AUTO-SAVE] Sauvegarde avant retour à l\'accueil...');
                
                // Sauvegarde de la vérification actuelle
            await sauvegarderVerification();
                
                // Sauvegarde automatique de la ronde en cours
                await sauvegarderRondeEnCours();
                
                // Message de confirmation
                showStatusMessage('Progression sauvegardée ! Vous pouvez reprendre cette ronde depuis l\'Historique.', 'success');
                
                // Attendre un peu pour que l'utilisateur voie le message
                setTimeout(() => {
            window.location.href = 'page_accueil.html';
                }, 1500);
            }
        });
    }



    // Gestion de la popup d'erreur
    const errorCloseBtn = document.getElementById('errorCloseBtn');
    if (errorCloseBtn) {
        errorCloseBtn.addEventListener('click', hideError);
    }

    // Initialiser les événements des formulaires
    initializeFormEvents();
    
    // NOUVEAU : Initialiser le bouton de finalisation
    initializeTerminerButton();
}

// Fonction pour initialiser les événements des formulaires
function initializeFormEvents() {
    // Équipements - radio buttons
    document.querySelectorAll('input[name="silos"], input[name="containers"], input[name="sqp"], input[name="ground"]').forEach(input => {
        input.addEventListener('change', (e) => {
            if (!verificationActuelle.equipmentStates) verificationActuelle.equipmentStates = {};
            verificationActuelle.equipmentStates[e.target.name] = e.target.value;
            console.log('État équipement mis à jour:', verificationActuelle.equipmentStates);
        });
    });

    // Mesures - inputs numériques
    document.querySelectorAll('#silo1-level, #pressure-level, #temp-level, #humidity-level').forEach(input => {
        input.addEventListener('input', (e) => {
            if (!verificationActuelle.measurements) verificationActuelle.measurements = {};
            verificationActuelle.measurements[e.target.id.replace('-level', '')] = parseFloat(e.target.value) || 0;
            console.log('Mesures mises à jour:', verificationActuelle.measurements);
        });
        // Ajout : afficher l'heure de saisie sous le champ, après l'unité
        input.addEventListener('blur', (e) => {
            let heure = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); // timeZone supprimé pour utiliser l'heure locale
            let heureId = e.target.id + '-heure';
            // Chercher le span.level-unit juste après l'input
            let parent = e.target.parentNode;
            let unitSpan = parent.querySelector('.level-unit');
            let heureElem = document.getElementById(heureId);
            if (!heureElem) {
                heureElem = document.createElement('div');
                heureElem.id = heureId;
                heureElem.style.fontSize = '11px';
                heureElem.style.color = '#888';
                heureElem.style.marginTop = '2px';
                // On l'ajoute après le span.level-unit
                if (unitSpan && unitSpan.nextSibling) {
                    parent.insertBefore(heureElem, unitSpan.nextSibling);
                } else if (unitSpan) {
                    parent.appendChild(heureElem);
                }
            }
            heureElem.textContent = '🕒 ' + heure;
        });
    });

    // Fonctionnement - radio buttons
    document.querySelectorAll('input[name="functionality"]').forEach(input => {
        input.addEventListener('change', (e) => {
            verificationActuelle.fonctionnement = e.target.value;
            console.log('Fonctionnement mis à jour:', verificationActuelle.fonctionnement);
        });
    });

    // Vérifications supplémentaires - checkboxes
    document.querySelectorAll('#check-1, #check-2, #check-3').forEach(input => {
        input.addEventListener('change', (e) => {
            if (!verificationActuelle.additionalChecks) verificationActuelle.additionalChecks = {};
            verificationActuelle.additionalChecks[e.target.id] = e.target.checked;
            console.log('Vérifications supplémentaires mises à jour:', verificationActuelle.additionalChecks);
        });
    });

    // Observations - textarea
    const observationText = document.getElementById('observationText');
    if (observationText) {
        observationText.addEventListener('input', (e) => {
            verificationActuelle.observations = e.target.value;
        });
    }
}

// Nouvelle fonction pour charger les données depuis le store centralisé
async function loadVerificationData() {
    try {
        // NOUVEAU : Gestion de la reprise d'une ronde
        const urlParams = new URLSearchParams(window.location.search);
        const isReprise = urlParams.get('reprise') === 'true';
        
        if (isReprise) {
            console.log('🔄 [REPRISE] Mode reprise détecté');
            await gererRepriseRonde();
        }
        
        // NOUVEAU : Utiliser le store centralisé avec fallback
        let rondeStore = window.rondeStore;
        
        // Si le store n'est pas initialisé, tenter une réinitialisation
        if (!rondeStore || !rondeStore.isReady()) {
            console.log('[STORE] Store non initialisé, tentative de réinitialisation...');
            
            // Utiliser le debugger pour une réinitialisation robuste
            if (window.etapeDebugger) {
                console.log('[STORE] Utilisation du debugger pour réinitialisation...');
                const reinitOk = await window.etapeDebugger.forcerReinitialisation();
                
                if (reinitOk) {
                    rondeStore = window.rondeStore;
                    console.log('[STORE] ✅ Réinitialisation réussie via debugger');
                } else {
                    console.log('[STORE] ❌ Réinitialisation échouée, fallback Excel');
                    await loadVerificationDataFromExcel();
                    return;
                }
            } else {
                // Méthode de réinitialisation classique si debugger non disponible
                const reinitOk = await reinitialiserStoreDepuisLocalStorage();
                
                if (!reinitOk) {
                    console.log('[STORE] Réinitialisation échouée, utilisation du fallback Excel');
                    await loadVerificationDataFromExcel();
                    return;
                }
                
                rondeStore = window.rondeStore;
            }
        }

        // Récupérer les données depuis le store
        etapesData = rondeStore.getEtapes();
        verificationsParEtape = rondeStore.getVerifications ? rondeStore.getVerifications() : rondeStore.data.excelData.verifications;

        console.log(`[STORE] Données de vérification chargées depuis le store`);
        console.log(`[STORE DEBUG] Étapes trouvées:`, etapesData);
        // Log de debug supprimé

        if (!etapesData || etapesData.length === 0) {
            console.error(`[STORE] ERREUR: Aucune étape trouvée. Store prêt: ${rondeStore.isReady()}`);
            console.error(`[STORE] Contenu du store:`, rondeStore.data);
            throw new Error("Aucune étape définie dans la configuration.");
        }

        // Vérification supplémentaire: s'assurer que l'étape demandée existe
        const etapeExiste = etapesData.some(e => e.numero === etapeNumero);
        if (!etapeExiste) {
            console.error(`[STORE] ERREUR: Étape ${etapeNumero} non trouvée dans:`, etapesData.map(e => `${e.numero}: ${e.titre}`));
            throw new Error(`L'étape ${etapeNumero} n'existe pas. Étapes disponibles: ${etapesData.map(e => e.numero).join(', ')}`);
        }

        // Définir la vérification actuelle basée sur verifNumero de l'URL
        const etapeVerifs = verificationsParEtape[etapeNumero];
        // Ajuster l'indexation : URL utilise 0,1,2... mais les données utilisent 1,2,3...
        const actualVerifNumero = verifNumero + 1;
        
        verificationActuelle = {
            etape: etapeNumero,
            numero: actualVerifNumero,
            equipmentStates: {},
            measurements: {},
            fonctionnement: null,
            additionalChecks: {},
            observations: '',
            status: null,
            photos: [],
            dynamicAnswers: {} // Pour les réponses aux questions dynamiques
        };

        // Charger les données sauvegardées
        chargerDonneesSauvegardees();
        
        // Mettre à jour l'interface
        updateUI();

    } catch (error) {
        console.error('Erreur lors du chargement des données:', error);
        afficherErreur(error.message);
    }
}

// NOUVELLE FONCTION : Gérer la reprise d'une ronde
async function gererRepriseRonde() {
    try {
        console.log('🔄 [REPRISE] Début de la gestion de la reprise');
        
        // Récupérer les données de reprise depuis le localStorage
        const repriseData = localStorage.getItem('reprise_ronde_data');
        if (!repriseData) {
            console.warn('⚠️ [REPRISE] Aucune donnée de reprise trouvée');
            return;
        }
        
        const donneesReprise = JSON.parse(repriseData);
        console.log('📋 [REPRISE] Données de reprise récupérées:', donneesReprise);
        
        // Mettre à jour l'ID de ronde actuel
        if (donneesReprise.rondeId) {
            localStorage.setItem('rondeActuelleId', donneesReprise.rondeId);
            localStorage.setItem('rondeActuelleIdLisible', donneesReprise.rondeId);
            window.rondeId = donneesReprise.rondeId;
            console.log('🔄 [REPRISE] ID de ronde mis à jour:', donneesReprise.rondeId);
        }
        
        // Mettre à jour le type de ronde
        if (donneesReprise.typeNom) {
            localStorage.setItem('rondeActuelleType', JSON.stringify({
                id: donneesReprise.typeId,
                nom: donneesReprise.typeNom
            }));
            localStorage.setItem('rondeActuelleTypeId', donneesReprise.typeId);
            console.log('🔄 [REPRISE] Type de ronde mis à jour:', donneesReprise.typeNom);
        }
        
        // Mettre à jour les paramètres de navigation
        if (donneesReprise.derniereEtape) {
            etapeNumero = donneesReprise.derniereEtape;
            console.log('🔄 [REPRISE] Étape mise à jour:', etapeNumero);
        }
        
        if (donneesReprise.derniereVerification !== undefined) {
            verifNumero = donneesReprise.derniereVerification;
            console.log('🔄 [REPRISE] Vérification mise à jour:', verifNumero);
        }
        
        // Mettre à jour l'URL pour refléter la position de reprise
        const url = new URL(window.location);
        url.searchParams.set('etape', etapeNumero);
        url.searchParams.set('verification', verifNumero);
        url.searchParams.delete('reprise'); // Nettoyer le paramètre de reprise
        window.history.replaceState({}, '', url);
        
        // NOUVEAU : Restaurer les vérifications sauvegardées
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[donneesReprise.rondeId] || {};
        
        if (Object.keys(rondeVerifications).length > 0) {
            console.log('🔄 [REPRISE] Restauration des vérifications sauvegardées:', {
                nombreEtapes: Object.keys(rondeVerifications).length,
                totalVerifications: Object.values(rondeVerifications).reduce((total, etape) => 
                    total + Object.keys(etape).length, 0
                )
            });
            
            // Les vérifications seront restaurées automatiquement par la fonction chargerDonneesSauvegardees()
            // qui est appelée après le chargement des données Excel
        } else {
            console.log('ℹ️ [REPRISE] Aucune vérification sauvegardée à restaurer');
        }
        
        // Afficher un message de reprise
        showStatusMessage(`Reprise de la ronde ${donneesReprise.rondeId} (${donneesReprise.progression}% terminée)`, 'info');
        
        // Nettoyer les données de reprise
        localStorage.removeItem('reprise_ronde_data');
        
        console.log('✅ [REPRISE] Reprise configurée avec succès');
        
    } catch (error) {
        console.error('❌ [REPRISE] Erreur lors de la gestion de la reprise:', error);
        showStatusMessage('Erreur lors de la reprise de la ronde', 'error');
    }
}

// Fonction pour charger les données depuis Excel (OBSOLÈTE, conservée pour référence si besoin)
async function loadVerificationDataFromExcel() {
    try {
        let workbook;
        
        // Vérifier si on utilise le fichier Excel depuis la base
        const fromDB = localStorage.getItem('rondeActuelleExcelFromDB') === 'true';
        
        if (fromDB) {
            // Charger depuis le buffer stocké dans le localStorage
            const excelBuffer = localStorage.getItem('rondeActuelleExcelBuffer');
            if (!excelBuffer) {
                throw new Error('Buffer Excel manquant pour cette ronde');
            }
            
            // Convertir le buffer base64 en ArrayBuffer pour XLSX
            const buffer = Buffer.from(excelBuffer, 'base64');
            console.log('Chargement du fichier Excel depuis le buffer en mémoire (verification.js)');
            
            // Lire les données Excel depuis le buffer
            workbook = XLSX.read(buffer, {type: 'buffer'});
        } else {
            // Méthode originale : lire depuis le fichier sur disque
            const excelPath = localStorage.getItem('rondeActuelleExcelPath');
            if (!excelPath || !fs.existsSync(excelPath)) {
                throw new Error('Fichier Excel non trouvé. Veuillez sélectionner un type de ronde valide.');
            }
            
            // Lire le fichier Excel
            workbook = XLSX.readFile(excelPath);
        }
        
        // Fonction pour trouver une feuille de calcul en ignorant la casse, les espaces et les accents
        const normalizeSheetName = name => (name || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        
        const findSheet = (workbook, sheetName) => {
            const normalizedNameToFind = normalizeSheetName(sheetName);
            const foundSheetName = workbook.SheetNames.find(name => normalizeSheetName(name) === normalizedNameToFind);
            return foundSheetName ? workbook.Sheets[foundSheetName] : null;
        };

        if (!findSheet(workbook, 'Etapes')) {
            throw new Error('Le fichier Excel ne contient pas la feuille "Etapes".');
        }
        
        // Charger les étapes
        const etapesSheet = findSheet(workbook, 'Etapes');
        const rawEtapes = XLSX.utils.sheet_to_json(etapesSheet, { defval: "" });
        console.log('[DEBUG EXCEL] Contenu brut de la feuille Etapes:', rawEtapes);
        // Formater les étapes (mapping tolérant)
        etapesData = rawEtapes
            .map((etape, idx) => {
                // Tolérance sur les noms de colonnes
                const numero = etape.numero || etape.Numéro || etape['Numéro'] || etape['numero'] || etape['NUMERO'];
                const titre = etape.titre || etape.Titre || etape['Titre'] || etape['titre'] || etape['TITRE'];
                return {
                    ...etape,
                    numero: Number(numero),
                    titre: titre
                };
            })
            .filter(etape => etape.numero && etape.titre);
        console.log(`${etapesData.length} étapes chargées (après mapping):`, etapesData);
        
        const verificationsSheet = findSheet(workbook, 'Verifications');
        // Charger les vérifications si la feuille existe
        if (verificationsSheet) {
            let rawVerifications = XLSX.utils.sheet_to_json(verificationsSheet, { defval: "" });
            
            // Regrouper par (etape_numero, verification_numero)
            if (!verificationsParEtape || Object.keys(verificationsParEtape).length === 0) {
                verificationsParEtape = {};
            } else {
                console.log('[PHOTO POINT] Préservation des vérifications existantes (pas de reset)');
            }
            rawVerifications.forEach(verif => {
                let etapeNum = Number(verif.etape_numero);
                let verifNum = Number(verif.verification_numero);

                if (!etapeNum || !verifNum) return;

                if (!verificationsParEtape[etapeNum]) {
                    verificationsParEtape[etapeNum] = {};
                }
                if (!verificationsParEtape[etapeNum][verifNum]) {
                    verificationsParEtape[etapeNum][verifNum] = {
                        etape_numero: etapeNum,
                        verification_numero: verifNum,
                        questionsList: []
                    };
                }

                // Déterminer le type de question avec une priorité
                // Bloc "texte seul" : titre rempli, choix/mesure/commentaire vides → procédure, intro, paragraphes (image optionnelle)
                let type, options;
                if (verif.mesure) {
                    type = 'mesure';
                    options = { unite: verif.unite || '' };
                } else if (verif.commentaire) {
                    type = 'commentaire';
                    options = {};
                } else if (verif.choix) {
                    type = 'choix';
                    options = { choix: verif.choix.split(';').map(c => c.trim()) };
                } else if (verif.titre && !(verif.mesure || verif.choix || (verif.commentaire && String(verif.commentaire).trim()))) {
                    type = 'texte_seul';
                    options = {};
                } else {
                    // Si aucun type n'est détecté, on passe à la ligne suivante
                    return;
                }

                const rawPhotoCol = (verif.photo_point_de_controle || verif.Photo_point_de_controle || '').toString().trim();
                if (rawPhotoCol && ipcRenderer) {
                    ipcRenderer.send('photo-point-log', { step: etapeNum, verif: verifNum, question: verif.question_numero, status: 'RAW', path: rawPhotoCol });
                }

                // Normaliser l'accès aux colonnes optionnelles (tolérant aux variantes)
                const norm = (s) => (s || '').toString().trim().toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g,'');
                const getField = (obj, aliases) => {
                    const map = {};
                    Object.keys(obj).forEach(k => { map[norm(k)] = obj[k]; });
                    for (const a of aliases) {
                        const v = map[norm(a)];
                        if (v !== undefined && v !== null && v !== '') return v;
                    }
                    return '';
                };

                const conditionCleRaw = getField(verif, ['condition_cle','conditioncle','condition_key','conditionkey','cle_condition']);
                const showIfCleRaw = getField(verif, ['afficher_si_cle','affichersicle','show_if_key','showifkey','affichersi_cle']);
                const showIfValRaw = getField(verif, ['afficher_si_valeur','affichersivaleur','show_if_value','showifvalue','valeur_condition']);
                const signatureFinRaw = getField(verif, ['signature_fin','signature_fin_verification','signaturefin']);
                if (signatureFinRaw && String(signatureFinRaw).toLowerCase().match(/^(oui|1|true|x|o|y)$/)) {
                    verificationsParEtape[etapeNum][verifNum].signatureRequired = true;
                }
                try { console.debug('[COND:RAW]', {
                    etape: etapeNum, verif: verifNum, q: verif.question_numero,
                    condition_cle: (conditionCleRaw||'').toString().trim(),
                    afficher_si_cle: (showIfCleRaw||'').toString().trim(),
                    afficher_si_valeur: (showIfValRaw||'').toString().trim()
                }); } catch(_) {}

                const question = {
                    numero: verif.question_numero,
                    titre: verif.titre,
                    type: type,
                    options: options,
                    valeur: null, // pour stocker la réponse
                    key_column: verif.key_column || verif.Key_column || null, // Support pour la colonne de mapping
                    // Nouveau : chemin vers la photo du point de contrôle (si fournie)
                    photoPointPath: (() => {
                        try {
                            // Priorité simple : utiliser directement la colonne brute si présente
                            if (rawPhotoCol) return rawPhotoCol;
                            // Détection plus large de la colonne photo (tolérance noms)
                            const normalize = k => (k || '').toString().trim().toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g,'');
                            let raw = verif.photo_point_de_controle || verif.Photo_point_de_controle || verif.photoPointDeControle || verif.PHOTO_POINT_DE_CONTROLE;
                            if (!raw) {
                                // Recherche heuristique : clé contenant 'photo' & 'point'
                                for (const key of Object.keys(verif)) {
                                    const nk = normalize(key);
                                    if (nk.includes('photo') && nk.includes('point') && verif[key] && typeof verif[key] === 'string') {
                                        raw = verif[key];
                                        break;
                                    }
                                }
                            }
                            if (!raw || typeof raw !== 'string') return null;
                            const trimmed = raw.trim();
                            if (!trimmed) return null;
                            if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed; // URL absolue
                            if (trimmed.startsWith('data:')) return trimmed; // déjà dataURL
                            if (typeof excelPath === 'string') {
                                const path = window.require ? window.require('path') : null;
                                if (path) {
                                    if (path.isAbsolute(trimmed)) return trimmed;
                                    const baseDir = path.dirname(excelPath);
                                    return path.join(baseDir, trimmed);
                                }
                            }
                            return trimmed;
                        } catch(e) {
                            console.warn('[PHOTO POINT] Erreur résolution chemin:', e);
                            return null;
                        }
                    })(),
                    // ===== Support des questions conditionnelles =====
                    conditionKey: (conditionCleRaw || '').toString().trim() || null,
                    showIf: (() => {
                        const key = (showIfCleRaw || '').toString().trim();
                        const rawVal = (showIfValRaw || '').toString().trim();
                        const values = rawVal ? rawVal.split('|').map(v => v.trim()).filter(Boolean) : [];
                        if (!key || values.length === 0) return null;
                        return { key, values };
                    })()
                };
                // (suppression des logs conditionnels)
                try { console.debug('[COND:PARSED]', {
                    q: question.numero,
                    conditionKey: question.conditionKey,
                    showIf: question.showIf
                }); } catch(_) {}
                // Fallback : si la propriété déjà existante fournie par rondeStore est disponible
                if ((!question.photoPointPath || question.photoPointPath === '') && verif.photoPointPath) {
                    question.photoPointPath = verif.photoPointPath;
                }
                if (window.ipcRenderer) {
                    ipcRenderer.send('photo-point-log', { step: etapeNum, verif: verifNum, question: question.numero, status: question.photoPointPath ? 'OK' : 'NONE', path: question.photoPointPath });
                }

                const qList = verificationsParEtape[etapeNum][verifNum].questionsList;
                qList.push(question);

                // Si c'est une question mère, mémoriser l'identifiant pour ses enfants
                if (question.conditionKey) {
                    verificationsParEtape[etapeNum][verifNum].__conditions = verificationsParEtape[etapeNum][verifNum].__conditions || {};
                    verificationsParEtape[etapeNum][verifNum].__conditions[question.conditionKey] = question.numero;
                }
            });

            console.log("Vérifications chargées:", verificationsParEtape);
        } else {
            console.warn("Feuille 'Verifications' non trouvée. Aucune vérification ne sera chargée.");
        }
        
        // Vérifier si l'étape demandée existe
        if (etapeNumero > etapesData.length || etapeNumero < 1 || !etapesData.some(e => e.numero === etapeNumero)) {
            console.error(`Tentative d'accès à l'étape ${etapeNumero} qui n'existe pas. Total étapes: ${etapesData.length}`);
            throw new Error(`L'étape ${etapeNumero} n'existe pas.`);
        }
        
        // Initialiser la vérification actuelle avec une structure standard
        verificationActuelle = {
            etape: etapeNumero,
            numero: verifNumero,
            equipmentStates: {},
            measurements: {},
            fonctionnement: null,
            additionalChecks: {},
            observations: '',
            status: null,
            photos: []  // Tableau pour stocker plusieurs photos
        };
        
        // Charger les données sauvegardées
        chargerDonneesSauvegardees();
        
        // Mettre à jour l'interface
        updateUI();
        
    } catch (error) {
        console.error('Erreur lors du chargement des données:', error);
        afficherErreur(error.message);
    }
}

// Fonction pour charger les données sauvegardées (CORRIGÉE)
function chargerDonneesSauvegardees() {
    try {
        // NOUVELLE STRUCTURE : Récupérer depuis la structure globale unifiée
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const savedData = startFresh ? null : (allVerifications[rondeId]?.[etapeNumero]?.[verifNumero]);
        
        console.log(`%c🔄 [CHARGEMENT] ========================================`, 'color: blue; font-weight: bold;');
        console.log(`🔄 [CHARGEMENT] Recherche: ronde=${rondeId}, etape=${etapeNumero}, verif=${verifNumero}`);
        console.log(`🔄 [CHARGEMENT] startFresh:`, startFresh);
        console.log(`🔄 [CHARGEMENT] allVerifications dans localStorage:`, allVerifications);
        console.log(`🔄 [CHARGEMENT] savedData trouvée:`, savedData);
        console.log(`🔄 [CHARGEMENT] savedData.dynamicAnswers:`, savedData?.dynamicAnswers);
        console.log(`🔄 [CHARGEMENT] Nombre de réponses dans savedData:`, Object.keys(savedData?.dynamicAnswers || {}).length);
        
    if (savedData) {
            // IMPORTANT : Fusionner intelligemment pour préserver dynamicAnswers
            if (!verificationActuelle) {
                verificationActuelle = savedData;
            } else {
                // Fusionner en préservant les dynamicAnswers existants et en ajoutant les nouveaux
                const existingDynamicAnswers = verificationActuelle.dynamicAnswers || {};
                const savedDynamicAnswers = savedData.dynamicAnswers || {};
                verificationActuelle = { 
                    ...verificationActuelle, 
                    ...savedData,
                    // Fusionner les dynamicAnswers (savedData prend priorité)
                    dynamicAnswers: { ...existingDynamicAnswers, ...savedDynamicAnswers }
                };
            }
            
                         console.log('✅ [CHARGEMENT] Données restaurées:', {
                equipmentStates: verificationActuelle.equipmentStates,
                measurements: verificationActuelle.measurements,
                fonctionnement: verificationActuelle.fonctionnement,
                observations: verificationActuelle.observations,
                photos: verificationActuelle.photos?.length || 0,
                photosDetails: verificationActuelle.photos,
                dynamicAnswers: Object.keys(verificationActuelle.dynamicAnswers || {}).length
            });
            
            return true; // Données trouvées et chargées
        } else {
            console.log('ℹ️ [CHARGEMENT] Aucune donnée sauvegardée trouvée - nouvelle vérification');
            return false; // Pas de données sauvegardées
        }
        
    } catch (error) {
        console.error('🚨 [CHARGEMENT] Erreur lors du chargement des données:', error);
        
        // FALLBACK : Essayer l'ancienne structure (migration)
        try {
            const verifKey = `verification-${rondeId}-${etapeNumero}-${verifNumero}`;
            const oldSavedData = startFresh ? null : localStorage.getItem(verifKey);
            
            if (oldSavedData) {
                console.log('🔄 [MIGRATION] Récupération depuis ancienne structure');
                const data = JSON.parse(oldSavedData);
            verificationActuelle = { ...verificationActuelle, ...data };
                
                // Migrer vers nouvelle structure
                let allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
                if (!allVerifications[rondeId]) allVerifications[rondeId] = {};
                if (!allVerifications[rondeId][etapeNumero]) allVerifications[rondeId][etapeNumero] = {};
                allVerifications[rondeId][etapeNumero][verifNumero] = data;
                localStorage.setItem('verifications', JSON.stringify(allVerifications));
                
                // Supprimer ancienne clé
                localStorage.removeItem(verifKey);
                
                console.log('✅ [MIGRATION] Données migrées avec succès');
                return true;
            }
        } catch (migrationError) {
            console.error('🚨 [MIGRATION] Erreur migration:', migrationError);
        }
        
        return false;
    }
}

// Fonction pour mettre à jour l'interface
function updateUI() {
    // Mettre à jour les titres
    const verificationTitle = document.getElementById('verificationTitle');
    if (verificationTitle) {
        verificationTitle.textContent = `Vérification ${verifNumero + 1}`;
    }
    
    const etapeIndicator = document.getElementById('etapeIndicator');
    if (etapeIndicator) {
        etapeIndicator.textContent = `Étape ${etapeNumero}/${etapesData.length}`;
    }
    
    // Log pour déboguer la détection de dernière vérification
    if (etapesData.length > 0) {
        const lastEtapeNum = etapesData[etapesData.length - 1].numero;
        const hasExcelVerifs = verificationsParEtape[lastEtapeNum] && Object.keys(verificationsParEtape[lastEtapeNum]).length > 0;
        console.log(`🔍 État détection dernière vérification:`, {
            etapeActuelle: etapeNumero,
            verifActuelle: verifNumero + 1,
            derniereEtape: lastEtapeNum,
            hasExcelVerifs: hasExcelVerifs,
            totalEtapes: etapesData.length
        });
        
        if (hasExcelVerifs) {
            const lastEtapeVerifs = verificationsParEtape[lastEtapeNum];
            const lastVerifNums = Object.keys(lastEtapeVerifs).map(Number).sort((a, b) => a - b);
            const lastVerifNum = lastVerifNums.length > 0 ? lastVerifNums[lastVerifNums.length - 1] : 1;
            console.log(`📋 Vérifications Excel détectées pour étape ${lastEtapeNum}:`, lastVerifNums, `-> dernière: ${lastVerifNum}`);
        } else {
            console.log(`⚙️ Utilisation logique par défaut (5 vérifications par étape)`);
        }
    }
    
    // Mettre à jour toutes les barres de progression
    updateAllProgressBars();
    
    // Mettre à jour la barre latérale
    updateSidebar();
    
    // 🔄 SÉQUENCE DE RESTAURATION CORRIGÉE
    
    // 1. Générer le contenu dynamique d'abord (crée les éléments DOM)
    const dynamicGenerated = genererContenuVerificationDynamique();
    
    // 2. Restaurer les valeurs dans les éléments créés (ATTENDRE que le DOM soit créé)
    setTimeout(() => {
        console.log('🔄 [UPDATE UI] Début de la restauration (DOM devrait être prêt)');
        console.log('🔄 [UPDATE UI] verificationActuelle.dynamicAnswers:', verificationActuelle.dynamicAnswers);
        console.log('🔄 [UPDATE UI] Nombre de réponses à restaurer:', Object.keys(verificationActuelle.dynamicAnswers || {}).length);
        
        if (!dynamicGenerated) {
            // Interface statique classique
            restaurerValeursInterface();
        } else {
            // Interface dynamique - RESTAURER LES RÉPONSES
            console.log('🔄 [UPDATE UI] Restauration des réponses dynamiques...');
            console.log('🔄 [UPDATE UI] Réponses à restaurer:', verificationActuelle.dynamicAnswers);
            restaurerReponsesDynamiques();
            
            // Forcer l'évaluation des questions conditionnelles après restauration
            setTimeout(() => {
                if (typeof evaluateConditionalQuestions === 'function') {
                    evaluateConditionalQuestions();
                }
                updateQuestionCounter();
            }, 100);
        }
    }, 200); // Délai augmenté pour s'assurer que le DOM est complètement créé
    
    // 3. TOUJOURS restaurer les observations (élément commun)
    setTimeout(() => {
    const observationText = document.getElementById('observationText');
        if (observationText && verificationActuelle.observations) {
            observationText.value = verificationActuelle.observations;
            console.log('🔄 [RESTAURATION] Observation restaurée:', verificationActuelle.observations);
            
            // Ouvrir automatiquement la section si une observation existe
            const obsContent = document.getElementById('obsGeneralContent');
            const obsChevron = document.getElementById('obsGeneralChevron');
            if (obsContent && obsChevron && verificationActuelle.observations.trim() !== '') {
                obsContent.style.display = 'block';
                obsChevron.style.transform = 'rotate(180deg)';
            }
        }
        // Anti-blocage: s'assurer que la zone reste éditable
        if (observationText) {
            try {
                observationText.removeAttribute('disabled');
                observationText.readOnly = false;
                observationText.style.pointerEvents = 'auto';
                observationText.style.userSelect = 'text';
                observationText.tabIndex = 0;
                
                // S'assurer que l'écouteur d'événement est bien attaché
                const hasInputListener = observationText.oninput !== null || 
                    Array.from(observationText.getEventListeners?.('input') || []).length > 0;
                
                if (!hasInputListener) {
                    observationText.addEventListener('input', (e) => {
                        if (verificationActuelle) {
                            verificationActuelle.observations = e.target.value;
                            console.log('[OBS] Observations mises à jour via updateUI:', e.target.value);
                        }
                    });
                }
                
                // Observer toute tentative de désactivation
                const obsObserver = new MutationObserver(() => {
                    if (observationText.disabled || observationText.readOnly || 
                        getComputedStyle(observationText).pointerEvents === 'none' ||
                        getComputedStyle(observationText).userSelect === 'none') {
                        console.warn('[OBS] Réactivation automatique de la zone observations');
                        observationText.disabled = false;
                        observationText.readOnly = false;
                        observationText.style.pointerEvents = 'auto';
                        observationText.style.userSelect = 'text';
                    }
                });
                obsObserver.observe(observationText, { attributes: true, attributeFilter: ['disabled', 'readonly', 'style', 'class'] });
            } catch (_) {}
        }
        // Focus de secours: activer le focus immédiat au premier pointerdown
        if (observationText) {
            const focusObs = (ev) => {
                try {
                    observationText.disabled = false;
                    observationText.readOnly = false;
                    observationText.style.pointerEvents = 'auto';
                    observationText.style.userSelect = 'text';
                    observationText.tabIndex = 0;
                    observationText.focus({ preventScroll: true });
                } catch (_) {}
            };
            const obsWrapper = observationText.closest('.observations-textarea') || observationText;
            (obsWrapper || observationText).addEventListener('pointerdown', focusObs, { capture: true, passive: true });
            // Nouveau: capter aussi les clics sur toute la section (hors boutons)
            const obsSection = document.querySelector('.observations-section');
            if (obsSection) {
                obsSection.addEventListener('pointerdown', (ev) => {
                    if (ev.target && ev.target.closest && ev.target.closest('#takePhotoBtn, #attachImageBtn')) return;
                    focusObs(ev);
                }, { capture: true, passive: true });
            }
        }
    }, 50); // Petit délai pour s'assurer que le DOM est créé
    
    // 4. TOUJOURS restaurer les photos (si elles existent)
    setTimeout(async () => {
        if (verificationActuelle.photos && verificationActuelle.photos.length > 0) {
            console.log('🔄 [RESTAURATION] Restauration des photos:', verificationActuelle.photos.length);
            await afficherMiniaturePhoto();
        }
    }, 100); // Délai plus long pour les photos
    
    // 5. TOUJOURS initialiser les états visuels des questions après restauration
    setTimeout(() => {
        initializeQuestionStates();
        updateQuestionCounter();
        console.log('✅ [RESTAURATION] États visuels des questions initialisés');
    }, 150); // Délai pour s'assurer que tout est restauré
    
    // Mettre à jour les boutons de navigation
    updateNavigationButtons();
}

/**
 * Calcule la progression globale de la ronde (en %)
 * UTILISE UNE LOGIQUE CORRIGÉE QUI COMPTE LES VRAIES VÉRIFICATIONS
 */
function calculateProgression(etapesData, verificationsParEtape) {
    console.log('[CALC PROGRESSION VERIF] Utilisation de la logique corrigée');
    
    // Récupérer l'ID de la ronde actuelle
    const rondeId = localStorage.getItem('rondeActuelleId') || '';
    
    // Récupérer les vérifications depuis localStorage
    const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
    const rondeVerifications = allVerifications[rondeId] || {};
    
    // COMPTER LES VRAIES VÉRIFICATIONS DEPUIS LA STRUCTURE DES DONNÉES
    let totalVerifications = 0;
    let completedVerifications = 0;
    
    // Pour chaque étape, compter ses vérifications réelles
    etapesData.forEach(etape => {
        // Obtenir les vérifications de cette étape depuis le store
        let etapeVerifs = null;
        if (window.rondeStore && rondeStore.isReady() && rondeStore.data.excelData && rondeStore.data.excelData.verifications) {
            etapeVerifs = rondeStore.data.excelData.verifications[etape.numero];
        }
        
        if (etapeVerifs) {
            const nbVerifsEtape = Object.keys(etapeVerifs).length;
            totalVerifications += nbVerifsEtape;
            
            // Compter les vérifications complétées pour cette étape
            const etapeVerifications = rondeVerifications[etape.numero] || {};
            Object.values(etapeVerifications).forEach(verif => {
                if (verif.status === 'completed' || verif.status === 'skipped' || verif.status === 'Skip') {
                    completedVerifications++;
                }
            });
            
            console.log(`[CALC PROGRESSION VERIF] Étape ${etape.numero}: ${nbVerifsEtape} vérifications au total`);
        }
    });
    
    // Calculer le pourcentage
    const percentage = totalVerifications > 0 ? Math.round((completedVerifications / totalVerifications) * 100) : 0;
    
    console.log(`[CALC PROGRESSION VERIF] Résultat corrigé: ${percentage}% (${completedVerifications}/${totalVerifications})`);
    console.log(`[CALC PROGRESSION VERIF] rondeId: ${rondeId}, étapes: ${etapesData.length}`);
    
    return percentage;
}

/**
 * Fonction pour vérifier si TOUTES les vérifications sont réellement complétées
 * UTILISE LA FONCTION CENTRALISÉE - NE PAS MODIFIER
 */
function areAllVerificationsCompleted() {
    // Utiliser la fonction centralisée pour garantir la cohérence
    return areAllVerificationsCompletedCentralisee(etapesData, verificationsParEtape, 'VERIF');
}

// Fonction pour mettre à jour les indicateurs de progression
function updateProgressIndicators() {
    // Utiliser la fonction centralisée
    updateAllProgressBars();
}

// Fonction pour mettre à jour la barre latérale
function updateSidebar() {
    console.log('[SIDEBAR] Mise à jour de la sidebar...');
    
    // Utiliser la vraie structure HTML de verification.html
    const stepsList = document.querySelector('.steps-list');

    if (!stepsList) {
        console.error('Element .steps-list not found in verification.html');
        return;
    }
    
    // DEBUG : Afficher les données actuelles
    try {
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        console.log('[DEBUG SIDEBAR] Données localStorage actuelles:', rondeVerifications);
    } catch (error) {
        console.error('[DEBUG SIDEBAR] Erreur lecture localStorage:', error);
    }

    // DEBUG : Afficher le contenu de etapesData
    console.log('[DEBUG VERIF] etapesData =', etapesData);
    // Si jamais etapesData ne contient qu'une seule étape ou est vide, recharge depuis le store si possible
    if (!etapesData || etapesData.length < 2) {
        if (window.rondeStore && typeof window.rondeStore.getEtapes === 'function' && window.rondeStore.isReady && window.rondeStore.isReady()) {
            etapesData = window.rondeStore.getEtapes();
            console.log('[DEBUG VERIF] etapesData rechargé depuis store =', etapesData);
        } else {
            console.error('[ERREUR VERIF] Impossible de recharger les étapes : le store n\'est pas prêt ou absent.');
            const stepsList = document.querySelector('.steps-list');
            if (stepsList) {
                stepsList.innerHTML = '<div style="color:red;padding:12px;">Erreur : étapes non disponibles. Veuillez relancer la ronde.</div>';
            }
        }
    }

    // Créer la liste de toutes les étapes
    stepsList.innerHTML = '';
    
    // Ajouter l'étape 0 (Plan général) au début
    const planGeneralCard = document.createElement('div');
    planGeneralCard.className = 'step-item completed';
    planGeneralCard.style.cursor = 'pointer';
    planGeneralCard.style.marginBottom = '4px';
    planGeneralCard.innerHTML = `
        <div class="step-status-dot"></div>
        <div class="step-card-header">
            <div class="step-info">
                <span class="step-number">0</span>
                <div class="step-title" style="flex:1;">
                    <div style="color:#1e40af;font-weight:600;">Plan général</div>
                    <div style="color:#6b7280;font-size:11px;">Vue d'ensemble</div>
                </div>
            </div>
            <div class="step-meta" style="display:flex;align-items:center;gap:8px;margin-left:auto;">
            </div>
        </div>
    `;
    planGeneralCard.addEventListener('click', () => {
        // Navigation vers la page étape avec l'étape 0
        window.location.href = 'etape.html?etape=0';
    });
    stepsList.appendChild(planGeneralCard);
    
    // Ajouter les autres étapes
    etapesData.forEach(etape => {
        // CORRIGER : Utiliser directement les données Excel pour compter les vraies vérifications
        let etapeVerifs = null;
        let nbVerifs = 0;
        
        if (rondeStore.isReady() && rondeStore.data.excelData && rondeStore.data.excelData.verifications) {
            etapeVerifs = rondeStore.data.excelData.verifications[etape.numero];
            nbVerifs = etapeVerifs ? Object.keys(etapeVerifs).length : 0;
        }
        
        console.log(`[DEBUG SIDEBAR VERIF] Étape ${etape.numero}: ${nbVerifs} vérifications trouvées dans Excel`);
        
        // LIRE LES DONNÉES SAUVEGARDÉES DANS LE LOCALSTORAGE
        let nbDone = 0;
        let nbSkipped = 0;
        
        if (nbVerifs > 0) {
            // Lire les statuts depuis le localStorage
            try {
                const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
                const rondeVerifications = allVerifications[rondeId] || {};
                const etapeVerifications = rondeVerifications[etape.numero] || {};
                
                // Compter les vérifications terminées et sautées
                Object.values(etapeVerifications).forEach(verif => {
                    if (verif.status === 'completed') {
                        nbDone++;
                    } else if (verif.status === 'skipped' || verif.status === 'Skip') {
                        nbSkipped++;
                    }
                });
                
                console.log(`[DEBUG SIDEBAR] Étape ${etape.numero}: Données localStorage - nbDone=${nbDone}, nbSkipped=${nbSkipped}`);
            } catch (error) {
                console.error(`[DEBUG SIDEBAR] Erreur lecture localStorage pour étape ${etape.numero}:`, error);
            }
        }
        
        const isCurrent = !isEtapeSignatureActive && etape.numero === etapeNumero;
        
        // DEBUG : Afficher les détails pour chaque étape
        console.log(`[DEBUG SIDEBAR] Étape ${etape.numero}: nbVerifs=${nbVerifs}, nbDone=${nbDone}, nbSkipped=${nbSkipped}, verifs=`, etapeVerifs);
        console.log(`[DEBUG SIDEBAR] Étape ${etape.numero}: etapeNumero=${etapeNumero}, isCurrent=${isCurrent}`);
        
        // Logique améliorée pour déterminer si l'étape est terminée
        let isDone = false;
        if (nbVerifs > 0) {
            // Une étape est terminée si toutes ses vérifications sont complétées OU sautées
            isDone = (nbDone + nbSkipped) === nbVerifs;
        } else {
            // Si pas de vérifications, considérer comme terminée si on a passé à l'étape suivante
            isDone = etape.numero < etapeNumero;
        }
        
        console.log(`[DEBUG SIDEBAR] Étape ${etape.numero}: isDone=${isDone}`);
        
        const isFuture = etape.numero > etapeNumero;
        
    const etapeCard = document.createElement('div');
    etapeCard.className = 'step-item';
    
    // Déterminer le statut de l'étape
    let stepStatus = 'future';
    if (isCurrent) {
        stepStatus = 'active';
    } else if (isDone) {
        if (nbSkipped === nbVerifs) {
            stepStatus = 'skipped';
        } else {
            stepStatus = 'completed';
        }
    }
    
    etapeCard.classList.add(stepStatus);
        etapeCard.style.cursor = isCurrent ? 'default' : 'pointer';
        etapeCard.style.marginBottom = '4px';
    etapeCard.innerHTML = `
            <div class=\"step-status-dot\"></div>
            <div class="step-card-header">
                <div class="step-info">
                    <span class="step-number">${etape.numero}</span>
                    <div class="step-title">${etape.titre || 'Étape ' + etape.numero}</div>
                </div>
                <div class="step-meta">
                    <div class="step-verif-count">${nbDone + nbSkipped}/${nbVerifs} V.</div>
                </div>
            </div>
        `;
        if (!isCurrent) {
            // MODIFICATION: Toujours permettre la navigation vers etape.html pour voir le contenu
            // Le blocage des vérifications se fait uniquement sur le bouton "Commencer la vérification"
            etapeCard.style.cursor = 'pointer';
            etapeCard.style.opacity = '1';
            etapeCard.addEventListener('click', async () => {
                // IMPORTANT : Sauvegarder avant de changer de page
                console.log('📝 [SIDEBAR ETAPE] Collecte et sauvegarde avant changement d\'étape...');
                collecterDonneesFormulaire();
                await sauvegarderVerification();
                await sauvegarderRondeEnCours();
                
                // Navigation toujours autorisée vers la page d'étape (plan détaillé + vue 3D)
                window.location.href = `etape.html?etape=${etape.numero}`;
            });
        }
    stepsList.appendChild(etapeCard);

        // Si c'est l'étape courante, afficher la liste des vérifications en dessous
        if (isCurrent) {
    const verifList = document.createElement('div');
            verifList.className = 'verif-list-accordion';
    verifList.style.cssText = 'margin-left: 0; display: flex; flex-direction: column; gap: 8px; margin-top: 10px;';
            const verifications = Object.values(etapeVerifs).sort((a, b) => a.verification_numero - b.verification_numero);
    verifications.forEach((verif, index) => {
        const isActive = index === verifNumero;
        
        // Récupérer le statut depuis localStorage
        let verifStatus = null;
        try {
            const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
            const rondeVerifications = allVerifications[rondeId] || {};
            const etapeVerifications = rondeVerifications[etape.numero] || {};
            // CORRECTION: Utiliser l'index basé sur 0 pour correspondre à la sauvegarde
            const savedVerif = etapeVerifications[index];
            verifStatus = savedVerif ? savedVerif.status : null;
        } catch (error) {
            console.error('Erreur lecture statut vérification:', error);
        }
        
        // Déterminer le statut et la couleur
        let statusClass = '';
        let statusIcon = '';
        let statusTooltip = '';
        
        if (verifStatus === 'completed') {
            statusClass = 'completed';
            statusIcon = '<i class="fas fa-check" style="margin-left: auto; color: #27ae60;"></i>';
            statusTooltip = 'Vérification effectuée';
        } else if (verifStatus === 'skipped' || verifStatus === 'Skip') {
            statusClass = 'skipped'; 
            statusIcon = '<i class="fas fa-forward" style="margin-left: auto; color: #f39c12;"></i>';
            statusTooltip = 'Vérification sautée';
        } else if (isActive) {
            statusClass = 'current';
            statusIcon = '<i class="fas fa-play" style="margin-left: auto; color: #3498db;"></i>';
            statusTooltip = 'Vérification en cours';
        } else {
            statusClass = 'pending';
            statusIcon = '';
            statusTooltip = 'Vérification non effectuée';
        }
        
        // Toutes les vérifications sont accessibles librement (pas de blocage séquentiel)
        const isDisabled = false;
        
        const verifBtn = document.createElement('button');
        verifBtn.className = `nav-btn verif-card ${statusClass}${isActive ? ' active' : ''}`;
        
        verifBtn.innerHTML = `
            <span class="verif-state-dot ${statusClass}" title="${statusTooltip}"></span>
            Vérification ${verif.verification_numero}
            ${statusIcon}
        `;
        
        if (!isActive && !isDisabled) {
            verifBtn.addEventListener('click', async () => {
                // IMPORTANT : Sauvegarder avant de naviguer vers une autre vérification
                console.log('📝 [SIDEBAR VERIF] Collecte et sauvegarde avant changement de vérification...');
                collecterDonneesFormulaire();
                await sauvegarderVerification();
                await naviguerVersVerificationOptimisee(etape.numero, index);
            });
        } else {
            verifBtn.disabled = true;
        }
        verifList.appendChild(verifBtn);
    });
            stepsList.appendChild(verifList);
        }
    });

    // Étape fixe "Signature de fin de ronde" (toujours en dernière, liée à toute la ronde)
    const signatureCard = document.createElement('div');
    signatureCard.className = 'step-item' + (isEtapeSignatureActive ? ' active' : '');
    signatureCard.style.cursor = isEtapeSignatureActive ? 'default' : 'pointer';
    signatureCard.style.marginBottom = '4px';
    signatureCard.innerHTML = `
        <div class="step-status-dot"></div>
        <div class="step-card-header">
            <div class="step-info">
                <span class="step-number"><i class="fas fa-signature" style="font-size:12px;"></i></span>
                <div class="step-title">Signature de fin de ronde</div>
            </div>
            <div class="step-meta"><div class="step-verif-count">—</div></div>
        </div>
    `;
    if (!isEtapeSignatureActive) {
        signatureCard.addEventListener('click', () => goToEtapeSignature());
    }
    stepsList.appendChild(signatureCard);
}

// Fonction pour restaurer les valeurs dans l'interface
function restaurerValeursInterface() {
    console.log('[DEBUG] Restauration des valeurs statiques', verificationActuelle);
    // Restaurer les états des équipements
    if (verificationActuelle.equipmentStates) {
        Object.entries(verificationActuelle.equipmentStates).forEach(([name, value]) => {
            const input = document.querySelector(`input[name="${name}"][value="${value}"]`);
            console.log(`[DEBUG] Equipement ${name} = ${value}`, input);
            if (input) input.checked = true;
        });
    }
    // Restaurer les mesures
    if (verificationActuelle.measurements) {
        Object.entries(verificationActuelle.measurements).forEach(([key, value]) => {
            const input = document.getElementById(`${key}-level`);
            // Log de debug supprimé
            if (input) input.value = value;
        });
    }
    // Restaurer le fonctionnement
    if (verificationActuelle.fonctionnement) {
        const input = document.querySelector(`input[name="functionality"][value="${verificationActuelle.fonctionnement}"]`);
        console.log(`[DEBUG] Fonctionnement = ${verificationActuelle.fonctionnement}`, input);
        if (input) input.checked = true;
    }
    // Restaurer les vérifications supplémentaires
    if (verificationActuelle.additionalChecks) {
        Object.entries(verificationActuelle.additionalChecks).forEach(([id, checked]) => {
            const input = document.getElementById(id);
            console.log(`[DEBUG] AdditionalCheck ${id} = ${checked}`, input);
            if (input) input.checked = checked;
        });
    }
    // Restaurer les observations
    const observationText = document.getElementById('observationText');
    if (observationText && verificationActuelle.observations) {
        console.log(`[DEBUG] Observation = ${verificationActuelle.observations}`, observationText);
        observationText.value = verificationActuelle.observations;
    }
}

// Fonction pour valider si la vérification est complète
function validerVerificationComplete() {
    let isValid = true;
    let missingFields = [];
    
    // CRITIQUE : Vérifier que verificationActuelle existe
    if (!window.verificationActuelle) {
        console.error('❌ [VALIDATION] verificationActuelle est undefined, initialisation...');
        window.verificationActuelle = {
            dynamicAnswers: {},
            equipmentStates: {},
            measurements: {},
            additionalChecks: {},
            photos: [],
            status: 'in-progress'
        };
    }
    
    // IMPORTANT : Forcer la collecte des données avant validation
    console.log('🔄 [VALIDATION] Collecte forcée des données avant validation');
    collecterDonneesFormulaire();
    
    // CAS SKIP: autoriser le passage si une raison est fournie
    const observationEl = document.getElementById('observationText');
    const obsText = observationEl ? observationEl.value.trim() : (verificationActuelle.observations || '').trim();
    if ((verificationActuelle.status === 'Skip' || verificationActuelle.status === 'skipped')) {
        if (obsText.length > 0) {
            console.log('[VALIDATION] Skip avec raison — validation acceptée');
            return true;
        } else {
            console.warn('[VALIDATION] Skip sans raison — refus');
            if (typeof showStatusMessage === 'function') {
                showStatusMessage('Veuillez saisir une raison dans les observations pour passer cette vérification.', 'warning');
            }
            return false;
        }
    }
    
    // Vérifier que dynamicAnswers existe après la collecte
    if (!verificationActuelle.dynamicAnswers) {
        verificationActuelle.dynamicAnswers = {};
    }
    
    console.log('🔍 [VALIDATION] État après collecte:', {
        verificationActuelle: !!verificationActuelle,
        dynamicAnswers: verificationActuelle.dynamicAnswers,
        nbReponses: Object.keys(verificationActuelle.dynamicAnswers).length
    });
    
    // Si on a du contenu dynamique, valider les réponses dynamiques
    const etapeVerifs = verificationsParEtape[etapeNumero];
    // Ajuster l'indexation : URL utilise 0,1,2... mais les données utilisent 1,2,3...
    const actualVerifNumero = verifNumero + 1;
    const currentVerif = etapeVerifs && etapeVerifs[actualVerifNumero];
    
    if (currentVerif && currentVerif.questionsList && currentVerif.questionsList.length > 0) {
        // Validation dynamique basée sur Excel - AMÉLIORÉE
        // Nombre réel de questions visibles (les questions conditionnelles masquées ne doivent pas bloquer)
        const visibleQuestionNumeroSet = new Set(
            Array.from(document.querySelectorAll('.equipment-item[data-question-numero]:not(.hidden-question)'))
                .map(el => el.getAttribute('data-question-numero'))
        );
        const requiredQuestions = visibleQuestionNumeroSet.size;
        const dynamicAnswers = verificationActuelle.dynamicAnswers || {};
        
        console.log('🔍 [VALIDATION] Validation des questions dynamiques');
        console.log('🔍 [VALIDATION] Questions requises:', requiredQuestions);
        console.log('🔍 [VALIDATION] Questions dans currentVerif:', currentVerif.questionsList);
        console.log('🔍 [VALIDATION] Questions détaillées:', currentVerif.questionsList.map((q, i) => `${i}: Q${q.numero} (${q.type})`));
        console.log('🔍 [VALIDATION] Première question structure:', currentVerif.questionsList[0]);
        console.log('🔍 [VALIDATION] Réponses dynamiques:', dynamicAnswers);
        console.log('🔍 [VALIDATION] Clés dans dynamicAnswers:', Object.keys(dynamicAnswers || {}));
        
        // DIAGNOSTIC COMPLET : Vérifier chaque question dans le DOM
        console.log('🔍 [VALIDATION] DIAGNOSTIC DOM : Vérification de chaque question dans le DOM');
        currentVerif.questionsList.forEach((question, index) => {
            console.log(`🔍 [DIAGNOSTIC] Question ${question.numero}:`);
            console.log(`  - Type: ${question.type}`);
            console.log(`  - Titre: ${question.titre}`);
            
            if (question.type === 'choix') {
                const radios = document.querySelectorAll(`input[type="radio"][data-question="choix-${question.numero}"]`);
                const checkedRadio = document.querySelector(`input[type="radio"][data-question="choix-${question.numero}"]:checked`);
                console.log(`  - Radios trouvés: ${radios.length}`);
                console.log(`  - Radio coché: ${checkedRadio ? checkedRadio.value : 'AUCUN'}`);
            }
        });
        
        // Vérifier chaque question individuellement
        let questionsManquantes = [];
        
        // Signature opérateur requise en fin de vérification
        if (currentVerif.signatureRequired && (!verificationActuelle.operatorSignature || !verificationActuelle.operatorSignature.dataUrl)) {
            isValid = false;
            missingFields.push('Signature de l\'opérateur requise en bas de cette vérification.');
        }

        currentVerif.questionsList.forEach((question, index) => {
            // Bloc texte seul (procédure, intro) : pas de réponse requise
            if (question.type === 'texte_seul') return;
            // IGNORE si la question est actuellement masquée (condition non satisfaite)
            const qNumStr = String(question.numero);
            if (!visibleQuestionNumeroSet.has(qNumStr)) {
                // Debug (optionnel)
                console.log(`🟡 [VALIDATION] Question ${question.numero} ignorée (masquée)`);
                return; // Ne pas exiger de réponse
            }
            // CORRECTION : Utiliser les vraies clés générées par le DOM
            const possibleKeys = [
                `choix-${question.numero}`,       // Format correct utilisé par les radio buttons
                `mesure-${question.numero}`,      // Format correct utilisé par les inputs numériques
                `commentaire-${question.numero}`, // Format correct utilisé par les textarea
                `question_${index}`,              // Format original (fallback)
                `${index + 1}`,                   // Index + 1 (fallback)
                question.numero?.toString(),      // Numéro de la question (fallback)
            ];
            
            let reponse = undefined;
            let usedKey = null;
            
            // Chercher la réponse avec l'une des clés possibles
            for (const key of possibleKeys) {
                if (dynamicAnswers[key] !== undefined) {
                    reponse = dynamicAnswers[key];
                    usedKey = key;
                    break;
                }
            }
            
            const hasAnswer = reponse !== undefined && 
                             reponse !== null && 
                             (typeof reponse === 'object' ? reponse.valeur !== '' && reponse.valeur !== null && reponse.valeur !== undefined : reponse !== '');
            
            // NOUVEAU : Vérifier si la question a une observation (considérée comme réponse valide)
            const questionObservations = verificationActuelle.questionObservations || {};
            const hasObservation = questionObservations[qNumStr] && questionObservations[qNumStr].trim() !== '';
            
            // Une question est considérée comme répondue si elle a une réponse OU une observation
            const isQuestionAnswered = hasAnswer || hasObservation;
            
            console.log(`🔍 [VALIDATION] Question ${question.numero} (index ${index}):`, {
                questionType: question.type,
                possibleKeys: possibleKeys,
                usedKey: usedKey,
                reponse: reponse,
                hasAnswer: hasAnswer,
                hasObservation: hasObservation,
                isQuestionAnswered: isQuestionAnswered,
                type: typeof reponse
            });
        
            if (!isQuestionAnswered) {
                console.log(`❌ [VALIDATION] Question ${question.numero} manquante à l'index ${index} (ni réponse ni observation)`);
                questionsManquantes.push(`Question ${question.numero}`);
            } else {
                if (hasObservation && !hasAnswer) {
                    console.log(`✅ [VALIDATION] Question ${question.numero} répondue via observation à l'index ${index}`);
                } else {
                    console.log(`✅ [VALIDATION] Question ${question.numero} répondue à l'index ${index}`);
                }
            }
        });
        
        if (questionsManquantes.length > 0) {
            isValid = false;
            
            // Créer des messages détaillés avec juste les numéros des questions
            const messagesDetailles = questionsManquantes.map(questionId => {
                // Extraire le numéro de la question
                const questionNumero = questionId.replace('Question ', '');
                return `• Question ${questionNumero}`;
            });
            
            // Créer le message principal selon le nombre de questions manquantes
            let messagePrincipal;
            if (questionsManquantes.length === 1) {
                messagePrincipal = `Il vous manque 1 question à répondre:`;
            } else {
                messagePrincipal = `Il vous manque ${questionsManquantes.length} questions à répondre:`;
            }
            
            // Assembler le message final
            if (questionsManquantes.length <= 8) {
                // Afficher toutes les questions manquantes si pas trop nombreuses
                missingFields.push(`${messagePrincipal}\n\n${messagesDetailles.join('\n')}`);
            } else {
                // Afficher les 5 premières + un compteur si trop nombreuses
                const premieresQuestions = messagesDetailles.slice(0, 5).join('\n');
                const nbRestantes = questionsManquantes.length - 5;
                missingFields.push(`${messagePrincipal}\n\n${premieresQuestions}\n... et ${nbRestantes} autres questions`);
            }
        }
        
        console.log('🔍 [VALIDATION] Questions manquantes:', questionsManquantes);
        console.log('🔍 [VALIDATION] Validation:', isValid ? 'PASSED' : 'FAILED');
    } else {
        // Validation statique classique
        const equipmentCount = Object.keys(verificationActuelle.equipmentStates || {}).length;
        if (equipmentCount < 2) {
            isValid = false;
            missingFields.push('États des équipements');
        }
        
        const measurementCount = Object.keys(verificationActuelle.measurements || {}).filter(key => 
            verificationActuelle.measurements[key] !== null && verificationActuelle.measurements[key] !== ''
        ).length;
        if (measurementCount < 2) {
            isValid = false;
            missingFields.push('Niveaux et mesures');
        }
        
        if (!verificationActuelle.fonctionnement) {
            isValid = false;
            missingFields.push('Fonctionnement');
        }
    }
    
    if (!isValid) {
        // Message beaucoup plus clair et informatif pour l'utilisateur
        let message;
        if (missingFields.length === 1) {
            message = `⚠️ Vérification incomplète !\n\n${missingFields[0]}\n\n📝 Veuillez répondre à toutes les questions avant de continuer.`;
        } else {
            message = `⚠️ Vérification incomplète !\n\n${missingFields.join('\n\n')}\n\n📝 Veuillez compléter tous les éléments manquants avant de continuer.`;
        }
        
        showStatusMessage(message, 'warning');
    }
    
    return isValid;
}

// Fonction pour sauvegarder la vérification
async function sauvegarderVerification() {
    console.log('🔥 [DEBUG] sauvegarderVerification() appelée !');
    
    if (!verificationActuelle) {
        console.warn('[SAVE] Tentative de sauvegarde sans verificationActuelle. Annulation.');
        return;
    }

    // S'assurer que les dernières données du formulaire sont collectées
    collecterDonneesFormulaire();

    // Le statut ('completed' ou 'Skip') est défini par la fonction appelante
    // S'il n'est pas défini, c'est une sauvegarde intermédiaire
    if (!verificationActuelle.status) {
        verificationActuelle.status = 'in-progress';
    }

    const dataToSave = {
        ...verificationActuelle,
        heureFin: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), // timeZone supprimé pour utiliser l'heure locale
        timestamp: getLocalDateTime()
    };

    // NOUVELLE LOGIQUE DE SAUVEGARDE UNIFIÉE
    try {
        // 1. Récupérer l'objet global des vérifications
        let allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');

        // 2. S'assurer que l'objet pour la ronde actuelle existe
        if (!allVerifications[rondeId]) {
            allVerifications[rondeId] = {};
        }

        // 3. S'assurer que l'objet pour l'étape actuelle existe
        if (!allVerifications[rondeId][etapeNumero]) {
            allVerifications[rondeId][etapeNumero] = {};
        }

        // 4. Sauvegarder les données de la vérification actuelle (index 0-based)
        allVerifications[rondeId][etapeNumero][verifNumero] = dataToSave;

        // 5. Réécrire l'objet global dans le localStorage
        localStorage.setItem('verifications', JSON.stringify(allVerifications));
        
        // 6. IMPORTANT : Après la première sauvegarde, désactiver le flag start_fresh
        // pour permettre la restauration des données lors des navigations futures
        if (startFresh) {
            console.log('🔓 [SAVE] Désactivation du flag start_fresh pour permettre la restauration');
            localStorage.setItem('start_fresh', 'false');
            startFresh = false;
        }
        
        console.log(`[SAVE] Vérification ${etapeNumero}-${verifNumero} sauvegardée pour la ronde ${rondeId} avec le statut : ${dataToSave.status}`);
        console.log(`[SAVE] ✅ dynamicAnswers sauvegardés:`, Object.keys(dataToSave.dynamicAnswers || {}).length, 'réponses');
        if (dataToSave.dynamicAnswers && Object.keys(dataToSave.dynamicAnswers).length > 0) {
            console.log(`[SAVE] Détail des dynamicAnswers sauvegardés:`, dataToSave.dynamicAnswers);
        } else {
            console.warn(`[SAVE] ⚠️ ATTENTION: Aucun dynamicAnswers sauvegardé !`);
        }

    } catch (error) {
        console.error('Erreur lors de la sauvegarde de la vérification dans la structure globale:', error);
        showStatusMessage("Erreur lors de la sauvegarde de la vérification.", "error");
    }
    
    // L'ancienne sauvegarde individuelle est maintenant obsolète et peut être supprimée si présente
    const verifKey = `verification-${rondeId}-${etapeNumero}-${verifNumero}`;
    localStorage.removeItem(verifKey);

    // Sauvegarder les mesures en base de données
    console.log('🔥 [DEBUG] Avant appel sauvegarderMesuresEnBase()');
    await sauvegarderMesuresEnBase();
    console.log('🔥 [DEBUG] Après appel sauvegarderMesuresEnBase()');

    // Mettre à jour l'état général de la ronde (progression, etc.)
    sauvegarderEtatRonde();
    
    // NOUVELLE FONCTIONNALITÉ : Sauvegarde automatique dans la base de données
    await sauvegarderRondeEnCours();
    
    // Mettre à jour le bouton "Valider le rapport"
    if (window.rondeStore && typeof window.rondeStore.getVerifications === 'function') {
        verificationsParEtape = window.rondeStore.getVerifications();
    }
    
    // Mettre à jour la sidebar immédiatement pour refléter les changements
    console.log('[SAVE] Mise à jour de la sidebar après sauvegarde');
    updateSidebar();
    
    // Mettre à jour toutes les barres de progression
    updateAllProgressBars();
    
    // DEBUG : Afficher les données sauvegardées pour vérification
    try {
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        console.log('[DEBUG SAVE] Données sauvegardées dans localStorage:', rondeVerifications);
    } catch (error) {
        console.error('[DEBUG SAVE] Erreur lecture localStorage:', error);
    }
}

// Fonction pour collecter les données du formulaire
function collecterDonneesFormulaire() {
    // Collecter les états des équipements
    verificationActuelle.equipmentStates = {};
    ['silos', 'containers', 'sqp', 'ground'].forEach(name => {
        const checkedInput = document.querySelector(`input[name="${name}"]:checked`);
        if (checkedInput) {
            verificationActuelle.equipmentStates[name] = checkedInput.value;
        }
    });
    
    // Collecter les mesures
    verificationActuelle.measurements = {};
    ['silo1', 'pressure', 'temp', 'humidity'].forEach(key => {
        const input = document.getElementById(`${key}-level`);
        if (input && input.value) {
            verificationActuelle.measurements[key] = parseFloat(input.value) || 0;
        }
    });
    
    // Collecter le fonctionnement
    const funcInput = document.querySelector('input[name="functionality"]:checked');
    if (funcInput) {
        verificationActuelle.fonctionnement = funcInput.value;
    }
    
    // Collecter les vérifications supplémentaires
    verificationActuelle.additionalChecks = {};
    ['check-1', 'check-2', 'check-3'].forEach(id => {
        const input = document.getElementById(id);
        if (input) {
            verificationActuelle.additionalChecks[id] = input.checked;
        }
    });
    
    // Collecter les observations par question
    if (!verificationActuelle.questionObservations) {
        verificationActuelle.questionObservations = {};
    }
    document.querySelectorAll('.question-observation-input').forEach(textarea => {
        const questionNumero = textarea.getAttribute('data-obs-for');
        const value = textarea.value.trim();
        if (questionNumero && value) {
            verificationActuelle.questionObservations[questionNumero] = value;
        }
    });
    console.log('[COLLECT] Observations par question:', verificationActuelle.questionObservations);
    
            // Collecter les réponses dynamiques (NOUVEAU)
        collecterReponsesDynamiques();
        
        // ✅ DEBUG : Afficher ce qui est sauvegardé
        console.log('🔍 [DEBUG SAUVEGARDE] Réponses dynamiques collectées:', verificationActuelle.dynamicAnswers);
    // Ajout : enregistrer l'heure de validation de la vérification
    verificationActuelle.heure = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); // timeZone supprimé pour utiliser l'heure locale
}

// Fonction pour collecter toutes les réponses dynamiques du DOM
function collecterReponsesDynamiques() {
    if (!verificationActuelle.dynamicAnswers) verificationActuelle.dynamicAnswers = {};
    
    console.log(`🔄 [COLLECT] Collecte des réponses dynamiques pour vérification ${etapeNumero}-${verifNumero}`);
    
    // DEBUG : Afficher tous les radios cochés AVANT collecte
    console.log('🔍 [COLLECT] Radios cochés AVANT collecte:');
    document.querySelectorAll('input[type="radio"]:checked').forEach(radio => {
        console.log(`  ✓ ${radio.getAttribute('data-question')}: ${radio.value} (name: ${radio.name})`);
    });
    
    // Récupérer la structure des questions pour enrichir avec les titres
    const etapeVerifs = verificationsParEtape[etapeNumero];
    const actualVerifNumero = verifNumero + 1;
    const currentVerif = etapeVerifs && etapeVerifs[actualVerifNumero];
    
    // Fonction helper pour enrichir une réponse avec le titre
    function enrichirAvecTitre(questionId, reponse) {
        if (currentVerif && currentVerif.questionsList) {
            // Extraire le numéro de la question depuis l'ID
            const questionNumero = questionId.split('-').pop();
            const questionData = currentVerif.questionsList.find(q => 
                q.numero == questionNumero || q.question_numero == questionNumero
            );
            if (questionData && questionData.titre) {
                reponse.titre = questionData.titre;
                console.log(`[COLLECT] Titre enrichi pour ${questionId}: "${questionData.titre}"`);
            }
        }
        return reponse;
    }
    
    // Inputs numériques dynamiques
    document.querySelectorAll('.dynamic-input[type="number"][data-question^="mesure-"]').forEach(input => {
        const questionId = String(input.getAttribute('data-question'));
        console.log('[COLLECT] Mesure', questionId, '=', input.value);
        
        // Récupérer l'unité : d'abord chercher si un select d'unité existe, sinon prendre depuis la config Excel
        let unite = '';
        const questionNumero = questionId.split('-')[1]; // Extraire le numéro de la question
        
        // Vérifier s'il y a un sélecteur d'unité (select)
        const unitSelect = document.querySelector(`select.unit-select[data-question-numero="${questionNumero}"]`);
        if (unitSelect) {
            unite = unitSelect.value;
            console.log(`✅ [COLLECT] Unité sélectionnée via select pour ${questionId}: ${unite}`);
        } else {
            // Fallback : récupérer l'unité depuis la configuration Excel
            if (verificationsParEtape && verificationsParEtape[etapeNumero]) {
                const actualVerifNumero = verifNumero + 1;
                const verification = verificationsParEtape[etapeNumero][actualVerifNumero];
                if (verification && verification.questionsList) {
                    const question = verification.questionsList.find(q => q.numero == questionNumero);
                    if (question && question.options) {
                        // Si multiple unités, prendre la première par défaut
                        if (question.options.multipleUnites && question.options.unites && question.options.unites.length > 0) {
                            unite = question.options.unites[0];
                        } else if (question.options.unite) {
                            unite = question.options.unite;
                        }
                        console.log(`✅ [COLLECT] Unité trouvée pour ${questionId}: ${unite}`);
                    }
                }
            }
        }
        
        let reponse = {
            type: 'mesure',
            valeur: input.value, // on garde la chaîne, même vide ou zéro
            unite: unite // Ajouter l'unité à la réponse
        };
        verificationActuelle.dynamicAnswers[questionId] = enrichirAvecTitre(questionId, reponse);
    });
    // Collecter TOUS les inputs radio cochés (SIMPLIFIÉ)
    console.log('🔍 [COLLECT] Collecte simplifiée de tous les radios cochés:');
    const allRadios = document.querySelectorAll('input[type="radio"]');
    console.log(`🔍 [COLLECT] Total radios trouvés dans le DOM: ${allRadios.length}`);
    const checkedRadios = document.querySelectorAll('input[type="radio"]:checked');
    console.log(`🔍 [COLLECT] Total radios cochés: ${checkedRadios.length}`);
    
    checkedRadios.forEach(input => {
        const questionId = input.getAttribute('data-question');
        console.log(`🔍 [COLLECT] Radio analysé: questionId="${questionId}", value="${input.value}", name="${input.name}"`);
        
        if (questionId) {
            // TOUJOURS collecter, même si déjà présent (pour debug)
            console.log(`✅ [COLLECT] Radio TROUVÉ et COLLECTÉ: ${questionId} = "${input.value}" (name: ${input.name})`);
            let reponse = {
                type: 'choix',
                valeur: input.value
            };
            verificationActuelle.dynamicAnswers[questionId] = enrichirAvecTitre(questionId, reponse);
            console.log(`✅ [COLLECT] Réponse sauvegardée dans dynamicAnswers["${questionId}"]:`, verificationActuelle.dynamicAnswers[questionId]);
        } else {
            console.warn(`⚠️ [COLLECT] Radio trouvé SANS data-question: value="${input.value}", name="${input.name}"`);
        }
    });
    
    // NOUVEAU: Vérifier chaque question individuellement dans le DOM
    console.log('🔍 [COLLECT] Vérification directe dans le DOM pour chaque question:');
    if (currentVerif && currentVerif.questionsList) {
        currentVerif.questionsList.forEach((question, index) => {
            const questionId = `choix-${question.numero}`;
            const checkedRadio = document.querySelector(`input[data-question="${questionId}"]:checked`);
            console.log(`[COLLECT DOM] Question ${question.numero}: questionId="${questionId}", radio trouvé=`, checkedRadio ? `OUI ("${checkedRadio.value}")` : 'NON');
        });
    }
    // Textarea dynamiques (commentaire)
    document.querySelectorAll('textarea.dynamic-input[data-question^="commentaire-"]').forEach(input => {
        const questionId = String(input.getAttribute('data-question'));
        console.log('[COLLECT] Commentaire', questionId, '=', input.value);
        let reponse = {
            type: 'commentaire',
            valeur: input.value
        };
        verificationActuelle.dynamicAnswers[questionId] = enrichirAvecTitre(questionId, reponse);
    });
    
    // Log final pour vérifier ce qui a été collecté
    console.log(`🔄 [COLLECT] FIN - Nombre total de réponses collectées:`, Object.keys(verificationActuelle.dynamicAnswers).length);
    console.log(`🔄 [COLLECT] Détail complet des réponses collectées:`, verificationActuelle.dynamicAnswers);
    console.log(`🔄 [COLLECT] Vérification finale - verificationActuelle.dynamicAnswers existe:`, !!verificationActuelle.dynamicAnswers);
}

// Fonction pour aller à la vérification précédente
async function allerVerificationPrecedente() {
    if (verifNumero > 0) {
        // OPTIMISATION : Navigation côté client sans rechargement
        await naviguerVersVerificationOptimisee(etapeNumero, verifNumero - 1);
    } else if (etapeNumero > 1) {
        // Aller à la dernière vérification de l'étape précédente (ici on doit recharger car changement d'étape)
        window.location.href = `verification.html?etape=${etapeNumero - 1}&verification=4`;
    } else {
        window.location.href = `etape.html?etape=${etapeNumero}`;
    }
}

// ===== NAVIGATION SPA ULTRA-RAPIDE POUR VÉRIFICATIONS =====
async function naviguerVersVerificationOptimisee(nouvelleEtape, nouvelleVerif, options = {}) {
    try {
        const startTime = performance.now();
        console.log(`🚀 [SPA VERIF] Navigation instantanée vers étape ${nouvelleEtape}, vérification ${nouvelleVerif}`);
        
        // PHASE 1 : Collecter les données AVANT sauvegarde
        console.log('🔄 [SPA VERIF] Collecte des données avant sauvegarde...');
        collecterDonneesFormulaire();
        console.log('🔄 [SPA VERIF] Données collectées, dynamicAnswers:', verificationActuelle.dynamicAnswers);
        
        // PHASE 2 : Sauvegarde ultra-rapide
        await sauvegarderVerification();
        
        // PHASE 2 : Mise à jour instantanée des variables
        etapeNumero = nouvelleEtape;
        verifNumero = nouvelleVerif;
        
        // PHASE 3 : URL mise à jour (instantané)
        if (!options.fromHistory) {
            window.history.pushState(
                { etape: etapeNumero, verification: verifNumero }, 
                `Vérification ${etapeNumero}-${verifNumero}`,
                `verification.html?etape=${etapeNumero}&verification=${verifNumero}`
            );
        }
        
        // PHASE 4 : Chargement intelligent des données (pas de réinitialisation brutale)
        const actualVerifNumero = verifNumero + 1;
        
        // PHASE 5 : Chargement données sauvegardées AVANT de créer la structure de base
        // IMPORTANT : Ne pas écraser verificationActuelle si des données existent
        const dataLoaded = chargerDonneesSauvegardees();
        
        // Créer une structure de base propre seulement si aucune donnée n'a été chargée
        if (!dataLoaded || !verificationActuelle) {
            verificationActuelle = {
                etape: etapeNumero,
                numero: actualVerifNumero,
                equipmentStates: {},
                measurements: {},
                fonctionnement: null,
                additionalChecks: {},
                observations: '',
                status: null,
                photos: [],
                dynamicAnswers: {}
            };
            console.log('🔄 [SPA VERIF] Nouvelle vérification - structure de base utilisée');
        } else {
            // S'assurer que les propriétés essentielles sont présentes même si des données existent
            if (!verificationActuelle.dynamicAnswers) {
                verificationActuelle.dynamicAnswers = {};
            }
            if (!verificationActuelle.photos) {
                verificationActuelle.photos = [];
            }
            console.log('🔄 [SPA VERIF] Données sauvegardées restaurées avec succès:', {
                dynamicAnswers: Object.keys(verificationActuelle.dynamicAnswers || {}).length,
                observations: verificationActuelle.observations ? 'oui' : 'non',
                photos: verificationActuelle.photos?.length || 0
            });
        }
        
        // PHASE 6 : Animation de transition douce
        addSPATransitionAnimation();
        
        // PHASE 7 : Mise à jour interface (DOM uniquement, pas de réseau)
        updateUIOptimisee();
        
        // PHASE 8 : Indicateur de performance
        const navTime = Math.round(performance.now() - startTime);
        showSPAVerificationPerformance(navTime);
        
        console.log(`🚀 [SPA VERIF] Navigation SPA terminée en ${navTime}ms (ULTRA-RAPIDE !)`);
        
    } catch (error) {
        console.error('🚨 [SPA VERIF] Erreur navigation SPA, fallback classique:', error);
        // Fallback vers navigation classique si erreur
        window.location.href = `verification.html?etape=${nouvelleEtape}&verification=${nouvelleVerif}`;
    }
}

// Fonction pour afficher l'indicateur de performance SPA
function showSPAVerificationPerformance(navTime) {
    // Créer l'indicateur s'il n'existe pas
    let indicator = document.getElementById('spaVerifPerformance');
    if (!indicator) {
        indicator = document.createElement('div');
        indicator.id = 'spaVerifPerformance';
        indicator.style.cssText = `
            position: fixed;
            top: 70px;
            right: 20px;
            background: linear-gradient(45deg, #FF6B35, #F7931E);
            color: white;
            padding: 8px 12px;
            border-radius: 20px;
            font-size: 12px;
            font-weight: bold;
            z-index: 10000;
            box-shadow: 0 4px 8px rgba(0,0,0,0.2);
            display: none;
            animation: slideInRight 0.3s ease;
        `;
        document.body.appendChild(indicator);
    }
    
    // Message de performance
    let message;
    let icon;
    if (navTime < 20) {
        message = `${navTime}ms - INSTANTANÉ!`;
        icon = '⚡';
    } else if (navTime < 50) {
        message = `${navTime}ms - Ultra-rapide`;
        icon = '🚀';
    } else {
        message = `${navTime}ms - Rapide`;
        icon = '✅';
    }
    
    indicator.innerHTML = `
        <span style="color: #FFD700; animation: pulse 1s infinite;">${icon}</span>
        <span style="margin-left: 6px;">Vérif SPA ${message}</span>
    `;
    
    // Afficher et masquer
    indicator.style.display = 'block';
    setTimeout(() => {
        if (indicator) {
            indicator.style.display = 'none';
        }
    }, 2500);
}

// ===== NAVIGATION SPA CROSS-PAGE (VÉRIFICATIONS ↔ ÉTAPES) =====
async function navigateToEtapeSPA(etapeNum) {
    try {
        const startTime = performance.now();
        console.log(`🚀 [SPA CROSS] Navigation ultra-rapide vers etape.html?etape=${etapeNum}`);
        
        // 1. Animation de sortie ultra-rapide
        const mainContent = document.querySelector('.main-content') || document.querySelector('.verification-container') || document.body;
        if (mainContent) {
            mainContent.style.transition = 'opacity 0.15s ease-out, transform 0.15s ease-out';
            mainContent.style.opacity = '0.3';
            mainContent.style.transform = 'translateX(-30px)';
        }
        
        // 2. Sauvegarde des données dans sessionStorage pour continuité
        try {
            const crossPageData = {
                fromVerification: true,
                etapeNumero: etapeNumero,
                verifNumero: verifNumero,
                lastVerification: verificationActuelle,
                timestamp: Date.now()
            };
            sessionStorage.setItem('spaNavigationData', JSON.stringify(crossPageData));
            console.log('🚀 [SPA CROSS] Données sauvegardées pour continuité SPA');
        } catch (error) {
            console.warn('🚀 [SPA CROSS] Erreur sauvegarde session:', error);
        }
        
        // 3. Petit délai pour l'animation + navigation
        await new Promise(resolve => setTimeout(resolve, 150));
        
        // 4. Navigation avec paramètre spécial pour indiquer SPA cross-page
        const targetUrl = `etape.html?etape=${etapeNum}&spa_from=verification&verif=${verifNumero}`;
        
        const navTime = Math.round(performance.now() - startTime);
        console.log(`🚀 [SPA CROSS] Navigation initiée en ${navTime}ms vers ${targetUrl}`);
        
        // 5. Navigation avec effet de continuité
        window.location.href = targetUrl;
        
    } catch (error) {
        console.error('🚨 [SPA CROSS] Erreur navigation SPA:', error);
        // Fallback navigation classique
        window.location.href = `etape.html?etape=${etapeNum}`;
    }
}

// ===== ANIMATION SPA CROSS-PAGE RETOUR VERS VÉRIFICATIONS =====
function addSPACrossPageAnimationVerification() {
    const mainContent = document.querySelector('.main-content') || document.querySelector('.verification-container') || document.body;
    if (mainContent) {
        // Animation d'entrée depuis etape
        mainContent.style.opacity = '0.3';
        mainContent.style.transform = 'translateX(-30px)';
        mainContent.style.transition = 'opacity 0.3s ease-out, transform 0.3s ease-out';
        
        setTimeout(() => {
            mainContent.style.opacity = '1';
            mainContent.style.transform = 'translateX(0)';
        }, 50);
        
        // Reset après animation
        setTimeout(() => {
            mainContent.style.transition = '';
        }, 350);
        
        console.log('🔄 [SPA CROSS] Animation d\'entrée vers vérifications appliquée');
    }
}

// Fonction pour ajouter l'animation de transition SPA
function addSPATransitionAnimation() {
    const mainContent = document.querySelector('.main-content') || document.querySelector('.verification-container');
    
    if (mainContent) {
        // Animation de fade ultra-rapide
        mainContent.style.transition = 'opacity 0.1s ease, transform 0.1s ease';
        mainContent.style.opacity = '0.7';
        mainContent.style.transform = 'translateX(10px)';
        
        // Retour à la normale après un micro-délai
        setTimeout(() => {
            mainContent.style.opacity = '1';
            mainContent.style.transform = 'translateX(0)';
        }, 50);
        
        // Nettoyer les styles après l'animation
        setTimeout(() => {
            mainContent.style.transition = '';
            mainContent.style.transform = '';
        }, 200);
    }
}

// Fonction de mise à jour d'interface optimisée SPA (ULTRA-RAPIDE)
function updateUIOptimisee() {
    console.log('🚀 [SPA UI] Mise à jour ultra-rapide de l\'interface');
    
    // 1. Mettre à jour le titre de la vérification
    const verificationTitle = document.getElementById('verificationTitle');
    if (verificationTitle) {
        const actualVerifNumero = verifNumero + 1;
        verificationTitle.textContent = `Vérification ${actualVerifNumero}`;
    }
    
    // 2. Mettre à jour l'indicateur d'étape
    const etapeIndicator = document.getElementById('etapeIndicator');
    if (etapeIndicator) {
        const actualVerifNumero = verifNumero + 1;
        const etapeVerifsObjet = verificationsParEtape[etapeNumero] || {};
        const totalVerifs = Object.keys(etapeVerifsObjet).length;
        etapeIndicator.textContent = `Étape ${actualVerifNumero}/${totalVerifs}`;
    }
    
    // 3. Régénérer le contenu de la vérification (DOM seulement)
    const dynamicGenerated = genererContenuVerificationDynamique();
    
    // 4. RESTAURATION COMPLÈTE DES DONNÉES (CRITIQUE !)
    // ATTENDRE que le DOM soit créé avant de restaurer - augmentation du délai
    setTimeout(() => {
        console.log('🔄 [SPA UI] Début de la restauration (DOM devrait être prêt)');
        console.log('🔄 [SPA UI] verificationActuelle.dynamicAnswers:', verificationActuelle.dynamicAnswers);
        console.log('🔄 [SPA UI] Nombre de réponses à restaurer:', Object.keys(verificationActuelle.dynamicAnswers || {}).length);
        
        if (!dynamicGenerated) {
            // Interface statique classique
            restaurerValeursInterface();
        } else {
            // Interface dynamique - RESTAURER LES RÉPONSES
            console.log('🔄 [SPA UI] Restauration des réponses dynamiques...');
            console.log('🔄 [SPA UI] Réponses à restaurer:', verificationActuelle.dynamicAnswers);
            restaurerReponsesDynamiques();
            
            // Forcer l'évaluation des questions conditionnelles après restauration
            setTimeout(() => {
                if (typeof evaluateConditionalQuestions === 'function') {
                    evaluateConditionalQuestions();
                }
                updateQuestionCounter();
            }, 100);
        }
        
        // 5. TOUJOURS restaurer observations + photos
        // Observations
        const observationText = document.getElementById('observationText');
        if (observationText && verificationActuelle.observations) {
            observationText.value = verificationActuelle.observations;
            console.log('🚀 [SPA UI] Observation restaurée:', verificationActuelle.observations);
            
            // Ouvrir automatiquement la section si une observation existe
            const obsContent = document.getElementById('obsGeneralContent');
            const obsChevron = document.getElementById('obsGeneralChevron');
            if (obsContent && obsChevron && verificationActuelle.observations.trim() !== '') {
                obsContent.style.display = 'block';
                obsChevron.style.transform = 'rotate(180deg)';
            }
        }
        
        // Photos
        if (verificationActuelle.photos && verificationActuelle.photos.length > 0) {
            console.log('🚀 [SPA UI] Restauration photos:', verificationActuelle.photos.length, verificationActuelle.photos);
            afficherMiniaturePhoto();
        } else {
            console.log('🚀 [SPA UI] Aucune photo à restaurer:', verificationActuelle.photos);
        }
    }, 200); // Délai augmenté pour s'assurer que le DOM est complètement créé
    
    // 6. Mise à jour indicateurs et navigation
    updateProgressIndicators();
    updateSidebar();
    updateNavigationButtons();
    
    console.log('🚀 [SPA UI] Interface SPA mise à jour avec restauration complète');
}

// Fonction pour aller à la vérification suivante
async function allerVerificationSuivante() {
    // VALIDATION OBLIGATOIRE : Vérifier que la vérification actuelle est complète
    if (!validerVerificationComplete()) {
        console.log('❌ [VALIDATION] Impossible de passer à la vérification suivante : vérification incomplète');
        showStatusMessage('❌ Vérification incomplète ! Vous devez répondre à toutes les questions avant de continuer.', 'error');
        return; // Bloquer la navigation
    }
    
    // Utiliser la fonction utilitaire centralisée
    const isLastVerif = isLastVerification();

    if (isLastVerif) {
        console.log('🚀 [OPTIM] Finalisation ultra-rapide de la ronde...');
        const startTime = performance.now();
        
        // OPTIMISATION : Traitement en parallèle et cache des données
        try {
            const now = new Date();
            const heureFin = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); // timeZone supprimé pour utiliser l'heure locale
            
            // CACHE : Une seule lecture du localStorage
            const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
            const user = JSON.parse(localStorage.getItem('user') || '{}');
            const typeObj = localStorage.getItem('rondeActuelleType') ? JSON.parse(localStorage.getItem('rondeActuelleType')) : null;
            
            // OPTIMISATION : Trouver la ronde une seule fois
            let ronde = rondes.find(r => r.id === rondeId);
            
            if (ronde) {
                // OPTIMISATION : Mise à jour en lot
                ronde.heureFin = heureFin;
                ronde.dateFin = getLocalDateTime();
                ronde.statut = 'terminee';
                ronde.progression = 100;
                
                // CORRECTION : Sauvegarder l'heure de fin dans le localStorage
                localStorage.setItem('rondeActuelleHeureFin', heureFin);
                localStorage.setItem('rondeHeureFin', heureFin);
                localStorage.setItem('heureFin', heureFin);
                
                // CACHE : Extraire les données nécessaires pour l'insertion DB
                // Correction : on envoie l'ID numérique pour la colonne id, et l'ID lisible nettoyé pour id_lisible
                let idNumerique = Number(ronde.id) || Number(rondeId) || null;
                
                // Si l'ID n'est pas numérique, générer un nouvel ID compatible PostgreSQL integer
                if (!idNumerique || isNaN(idNumerique)) {
                    // Générer un ID basé sur les derniers chiffres du timestamp pour rester dans les limites integer
                    const timestamp = Date.now();
                    // Prendre les 9 derniers chiffres pour rester sous la limite PostgreSQL (2,147,483,647)
                    idNumerique = parseInt(timestamp.toString().slice(-9));
                    
                    // Sécurité : vérifier que l'ID ne dépasse pas la limite PostgreSQL integer
                    const MAX_POSTGRES_INT = 2147483647;
                    if (idNumerique > MAX_POSTGRES_INT) {
                        // Si c'est encore trop grand, utiliser un ID plus petit
                        idNumerique = parseInt(timestamp.toString().slice(-8)) || Math.floor(Math.random() * 1000000);
                    }
                    
                    console.log('[DEBUG] ID numérique généré automatiquement (compatible PostgreSQL):', idNumerique);
                }
                
                // Vérification finale de la compatibilité PostgreSQL
                const MAX_POSTGRES_INT = 2147483647;
                if (idNumerique > MAX_POSTGRES_INT) {
                    console.warn('[DEBUG] ID trop grand pour PostgreSQL, génération d\'un nouvel ID');
                    idNumerique = Math.floor(Math.random() * 1000000) + Date.now() % 1000000;
                    console.log('[DEBUG] Nouvel ID généré:', idNumerique);
                }
                
                let idLisible = cleanRondeId(localStorage.getItem('rondeActuelleIdLisible'));
                if (!idLisible) {
                    // Fallback : utiliser rondeId nettoyé
                    idLisible = cleanRondeId(rondeId);
                }
                
                // Récupération sécurisée de userId
                let userId = user && user.id ? user.id : null;
                if (!userId) {
                    // Fallback : essayer de récupérer depuis localStorage
                    const storedUser = JSON.parse(localStorage.getItem('user') || '{}');
                    userId = storedUser.id || null;
                }
                
                // Récupération sécurisée de typeId
                let typeId = ronde.typeRondeId || ronde.type_id || ronde.typeId || null;
                if (!typeId && typeObj) {
                    typeId = typeObj.id || typeObj.type_id || null;
                }
                if (!typeId) {
                    // Fallback : essayer depuis localStorage
                    const storedTypeId = localStorage.getItem('rondeActuelleTypeId');
                    const storedType = localStorage.getItem('rondeActuelleType');
                    
                    console.log('[DEBUG] Recherche typeId avec fallback:', { storedTypeId, storedType });
                    
                    if (storedTypeId) {
                        console.log('[DEBUG] Traitement de storedTypeId:', storedTypeId);
                        // Si c'est déjà un nombre, l'utiliser directement
                        if (!isNaN(storedTypeId)) {
                            typeId = parseInt(storedTypeId);
                            console.log('[DEBUG] TypeId numérique direct:', typeId);
                        } else if (storedTypeId.startsWith('type_')) {
                            // Format type_timestamp_id - extraire le dernier nombre après le dernier underscore
                            const parts = storedTypeId.split('_');
                            const lastPart = parts[parts.length - 1];
                            console.log('[DEBUG] Extraction depuis format type_:', { parts, lastPart });
                            if (!isNaN(lastPart) && lastPart.length > 0) {
                                typeId = parseInt(lastPart);
                                console.log('[DEBUG] TypeId extrait:', typeId);
                            }
                        }
                    }
                    
                    if (!typeId && storedType) {
                        console.log('[DEBUG] Tentative d\'extraction depuis storedType');
                        // Essayer d'extraire l'ID depuis l'objet type
                        try {
                            const typeObj = JSON.parse(storedType);
                            console.log('[DEBUG] TypeObj parsé:', typeObj);
                            let candidateId = typeObj.id || typeObj.type_id || null;
                            
                            if (candidateId) {
                                if (!isNaN(candidateId)) {
                                    typeId = parseInt(candidateId);
                                    console.log('[DEBUG] TypeId depuis typeObj (numérique):', typeId);
                                } else if (typeof candidateId === 'string' && candidateId.startsWith('type_')) {
                                    const parts = candidateId.split('_');
                                    const lastPart = parts[parts.length - 1];
                                    if (!isNaN(lastPart) && lastPart.length > 0) {
                                        typeId = parseInt(lastPart);
                                        console.log('[DEBUG] TypeId depuis typeObj (extrait):', typeId);
                                    }
                                }
                            }
                        } catch (e) {
                            console.warn('[DEBUG] Impossible de parser rondeActuelleType:', e);
                        }
                    }
                }
                
                // Validation finale du typeId - récupération depuis la base
                if (!typeId || isNaN(typeId)) {
                    console.warn('[DEBUG] TypeId non numérique, récupération depuis la base de données');
                    
                    try {
                        // Récupérer la liste des types de ronde depuis la base
                        const typesResult = await ipcRenderer.invoke('get-ronde-types');
                        if (typesResult.success && typesResult.types && typesResult.types.length > 0) {
                            console.log('[DEBUG] Types de ronde disponibles:', typesResult.types);
                            
                            // Chercher le type par nom ou ID stocké
                            const storedType = localStorage.getItem('rondeActuelleType');
                            const storedTypeId = localStorage.getItem('rondeActuelleTypeId');
                            
                            let matchingType = null;
                            
                            // 1. Chercher par nom si disponible
                            if (storedType) {
                                try {
                                    const typeObj = JSON.parse(storedType);
                                    const typeName = typeObj.nom || typeObj.name;
                                    matchingType = typesResult.types.find(t => 
                                        t.nom === typeName || t.name === typeName
                                    );
                                    if (matchingType) {
                                        console.log('[DEBUG] Type trouvé par nom:', matchingType);
                                    }
                                } catch (e) {
                                    console.warn('[DEBUG] Erreur parsing storedType:', e);
                                }
                            }
                            
                            // 2. Chercher par ID stocké (format type_xxx_yyy)
                            if (!matchingType && storedTypeId && storedTypeId.startsWith('type_')) {
                                matchingType = typesResult.types.find(t => 
                                    t.id && t.id.toString() === storedTypeId
                                );
                                if (matchingType) {
                                    console.log('[DEBUG] Type trouvé par ID stocké:', matchingType);
                                }
                            }
                            
                            // 3. Utiliser le premier type disponible si rien trouvé
                            if (!matchingType) {
                                matchingType = typesResult.types[0];
                                console.warn('[DEBUG] Aucun type correspondant trouvé, utilisation du premier type disponible:', matchingType);
                            }
                            
                            // Utiliser l'ID entier de la base de données directement
                            if (matchingType && matchingType.id) {
                                typeId = matchingType.id; // L'ID de la base est déjà un entier
                                console.log('[DEBUG] TypeId utilisé depuis la base (entier):', typeId);
                            }
                        } else {
                            console.error('[DEBUG] Aucun type de ronde disponible dans la base');
                            alert('Erreur : Aucun type de ronde disponible. Veuillez contacter l\'administrateur.');
                            return;
                        }
                    } catch (error) {
                        console.error('[DEBUG] Erreur lors de la récupération des types depuis la base:', error);
                        alert('Erreur : Impossible de récupérer les types de ronde. Veuillez réessayer.');
                        return;
                    }
                    
                    // Vérification finale
                    if (!typeId || isNaN(typeId)) {
                        console.error('[DEBUG] Impossible de déterminer un typeId valide');
                        alert('Erreur : Type de ronde invalide. Veuillez redémarrer la ronde.');
                        return;
                    }
                }
                
                // Récupération sécurisée de dateDebut
                let dateDebut = ronde.dateDebut || ronde.date_debut || localStorage.getItem('rondeDateDebut') || null;
                if (!dateDebut) {
                    // Fallback : utiliser la date actuelle
                    dateDebut = getLocalDateTime();
                }
                
                // 🎯 Correction : Récupérer l'id numérique officiel depuis le serveur pour cet idLisible
                let idNumeriqueFinal = idNumerique;
                if (window.electron && window.electron.invoke) {
                    try {
                        const numericIdFromServer = await window.electron.invoke('get-ronde-id-from-lisible', { idLisible });
                        if (numericIdFromServer && numericIdFromServer.numericId) {
                            idNumeriqueFinal = numericIdFromServer.numericId;
                            console.log('[DEBUG] Correction id numérique depuis serveur:', idNumeriqueFinal);
                        }
                    } catch (e) {
                        console.warn('[DEBUG] Impossible de récupérer l\'id numérique officiel:', e);
                    }
                }
                
                const insertData = {
                    id: idNumeriqueFinal,
                    idLisible: idLisible,
                    userId: userId,
                    typeId: typeId,
                    dateDebut: dateDebut,
                    heureFin: heureFin,
                    statut: 'terminee'
                };
                
                console.log('[DEBUG] insertData envoyé à insert-ronde:', insertData);
                
                // Vérification finale des paramètres critiques
                if (!insertData.userId) {
                    console.error('[DEBUG] UserId manquant pour insert-ronde');
                    alert('Erreur : Utilisateur non identifié. Veuillez vous reconnecter.');
                    return;
                }
                
                if (!insertData.typeId || isNaN(insertData.typeId)) {
                    console.warn('[DEBUG] TypeId potentiellement problématique, mais on continue:', insertData.typeId);
                    // On transforme en entier valide pour éviter l'erreur
                    insertData.typeId = parseInt(insertData.typeId) || 1;
                }
                
                console.log('[DEBUG] Paramètres finaux pour insert-ronde:', insertData);
                
                // OPTIMISATION : Sauvegarde localStorage immédiate
                localStorage.setItem('rondes', JSON.stringify(rondes));
                localStorage.setItem('rondeHeureFin', heureFin);
                localStorage.setItem('rondeActuelleHeureFin', heureFin);
                console.log('[DEBUG] Heure de fin sauvegardée:', heureFin);
                
                console.log('🎉 [OPTIM] Ronde sauvegardée en mémoire:', ronde);
                
                // 🚀 PHASE 2 : Export des données de rapport pour affichage instantané
                try {
                    if (window.rondeStore && window.rondeStore.isReady()) {
                        const rapportData = window.rondeStore.exportForRapport(rondeId);
                        sessionStorage.setItem('rapportData', JSON.stringify(rapportData));
                        console.log('🚀 [RAPPORT] Données de rapport pré-générées et mises en cache');
                    } else {
                        console.warn('🚀 [RAPPORT] Store non disponible, rapport utilisera le mode legacy');
            }
        } catch (error) {
                    console.error('🚀 [RAPPORT] Erreur lors de la pré-génération:', error);
                }
                
                // 🎯 SIMPLIFICATION : Utiliser directement insert-ronde (le serveur gère les conflits)
                console.log(`🔄 [DEBUG] Finalisation de la ronde ${idLisible}...`);
                
                const dbPromise = ipcRenderer.invoke('insert-ronde', insertData).then(async (insertResponse) => {
                    if (insertResponse && insertResponse.success && insertResponse.numericId) {
                        window.numericRondeId = insertResponse.numericId;
                        localStorage.setItem('numericRondeId', insertResponse.numericId);
                        console.log('[DEBUG] ID numérique de la ronde stocké:', insertResponse.numericId);
                        
                        // Sauvegarder toutes les mesures qui n'ont pas pu être sauvegardées pendant la ronde
                        try {
                            await sauvegarderToutesMesuresEnFinDeRonde();
                            console.log('✅ [MESURES] Sauvegarde finale des mesures terminée');
                        } catch (error) {
                            console.error('❌ [MESURES] Erreur lors de la sauvegarde finale:', error);
                        }
                        
                        // Navigation vers la page de rapport UNIQUEMENT après succès
                        window.location.href = 'rapport_ronde.html';
                    } else {
                        console.error('[ERREUR] insert-ronde n\'a pas retourné d\'ID numérique !', insertResponse);
                        alert('[ERREUR] insert-ronde n\'a pas retourné d\'ID numérique ! ' + JSON.stringify(insertResponse));
                    }
                }).catch(e => {
                    console.error('Erreur insertion DB (traitement insert-ronde):', e);
                    alert('Erreur insertion DB (traitement insert-ronde): ' + e.message);
                });
                
            } else {
                console.error('Ronde non trouvée pour finalisation');
                window.location.href = 'rapport_ronde.html';
            }
            
        } catch (error) {
            console.error('Erreur lors de la finalisation optimisée:', error);
            // Fallback vers navigation simple
        window.location.href = 'rapport_ronde.html';
        }
        
        return;
    }

    // CORRECTION : Navigation normale avec la structure OBJET (pas tableau)
    const etapeVerifsObjet = verificationsParEtape[etapeNumero] || {};
    const etapeVerifsKeys = Object.keys(etapeVerifsObjet).map(Number).sort((a, b) => a - b);
    
    console.log('DEBUG navigation normale CORRIGÉE:', {
        etapeNumero,
        verifNumero,
        etapeVerifsObjet,
        etapeVerifsKeys,
        nextVerifIndex: verifNumero + 1,
        actualVerifNumero: verifNumero + 1
    });
    
    // Convertir verifNumero (0-based) vers verification_numero (1-based)
    const currentVerifNum = verifNumero + 1;
    const nextVerifNum = currentVerifNum + 1;
    
    // Vérifier s'il y a une vérification suivante dans la même étape
    if (etapeVerifsKeys.includes(nextVerifNum)) {
        // OPTIMISATION : Navigation côté client sans rechargement de page
        console.log(`Navigation vers vérification ${verifNumero + 1} de l'étape ${etapeNumero}`);
        await naviguerVersVerificationOptimisee(etapeNumero, verifNumero + 1);
    } else if (etapeNumero < etapesData[etapesData.length - 1].numero) {
        // Fin des vérifications de l'étape actuelle - aller à la page de l'étape suivante
        const nextEtapeNum = etapesData.find(e => e.numero > etapeNumero)?.numero;
        console.log(`Fin des vérifications de l'étape ${etapeNumero}, navigation vers étape ${nextEtapeNum}`);
        window.location.href = `etape.html?etape=${nextEtapeNum}`;
    } else {
        // Par sécurité, aller à la synthèse
        console.log('🔄 Navigation par sécurité vers la synthèse');
        const now = new Date();
        const heureFin = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); // timeZone supprimé pour utiliser l'heure locale
        localStorage.setItem('rondeHeureFin', heureFin);
        localStorage.setItem('rondeActuelleHeureFin', heureFin);
        console.log('[DEBUG] Heure de fin sauvegardée (sécurité):', heureFin);
            window.location.href = 'rapport_ronde.html';
    }
}

// Fonction utilitaire pour détecter si on est à la dernière vérification
function isLastVerification() {
    if (etapesData.length === 0) return false;
    
    const lastEtapeNum = etapesData[etapesData.length - 1].numero;
    
    // Utiliser la structure OBJET (pas tableau)
    const lastEtapeVerifsObjet = verificationsParEtape[lastEtapeNum] || {};
    const lastEtapeVerifsKeys = Object.keys(lastEtapeVerifsObjet).map(Number).sort((a, b) => a - b);
    
    if (lastEtapeVerifsKeys.length > 0) {
        const lastVerifNum = lastEtapeVerifsKeys[lastEtapeVerifsKeys.length - 1]; // Plus grand numero
        const currentVerifNum = verifNumero + 1; // Convertir 0-based vers 1-based
        
        // On est à la dernière vérification si on est à la dernière étape ET au dernier numero
        const isLast = (etapeNumero === lastEtapeNum && currentVerifNum === lastVerifNum);
        
        console.log('DEBUG isLastVerification:', {
            etapeNumero,
            lastEtapeNum,
            verifNumero,
            currentVerifNum,
            lastVerifNum,
            isLast,
            lastEtapeVerifsKeys
        });
        
        return isLast;
    } else {
        // Si pas de vérifications Excel définies pour la dernière étape, utiliser la logique par défaut
        const defaultVerifPerEtape = 5;
        return (etapeNumero === lastEtapeNum && verifNumero === (defaultVerifPerEtape - 1));
    }
}

// Fonction pour vérifier si TOUTES les vérifications sont réellement complétées
function areAllVerificationsCompleted() {
    try {
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        
        let totalVerifs = 0;
        let completedVerifs = 0;
        
        etapesData.forEach(etape => {
            const etapeVerifsLocalStorage = rondeVerifications[etape.numero] || {};
            const etapeVerifs = Object.keys(etapeVerifsLocalStorage).length > 0 ? etapeVerifsLocalStorage : (verificationsParEtape[etape.numero] || {});
            
            Object.values(etapeVerifs).forEach(verif => {
                totalVerifs++;
                if (verif.status === 'completed' || verif.status === 'skipped' || verif.status === 'Skip') {
                    completedVerifs++;
                }
            });
        });
        
        const allCompleted = totalVerifs > 0 && completedVerifs === totalVerifs;
        console.log('🔍 [VERIF COMPLETION] Total:', totalVerifs, 'Complétées:', completedVerifs, 'Toutes complétées:', allCompleted);
        
        return allCompleted;
    } catch (error) {
        console.error('[VERIF COMPLETION] Erreur:', error);
        return false;
    }
}

// Fonction pour mettre à jour les boutons de navigation
function updateNavigationButtons() {
    const saveVerificationBtn = document.getElementById('saveVerificationBtn');

    // Utiliser la fonction utilitaire centralisée
    const isLastVerif = isLastVerification();
    // NOUVELLE VÉRIFICATION : S'assurer que TOUTES les vérifications sont complétées
    const allCompleted = areAllVerificationsCompleted();

    if (saveVerificationBtn) {
        // N'afficher "Terminer la ronde" QUE si on est à la dernière vérification ET que tout est complété
        if (isLastVerif && allCompleted) {
            saveVerificationBtn.innerHTML = '<i class="fas fa-check-circle"></i> Terminer la ronde';
            saveVerificationBtn.style.backgroundColor = '#27ae60'; // Vert pour indiquer la fin
            saveVerificationBtn.style.fontSize = '1.1em';
            saveVerificationBtn.style.fontWeight = 'bold';
            console.log('🎯 Bouton "Terminer la ronde" affiché - Dernière vérif ET tout complété');
        } else {
            saveVerificationBtn.innerHTML = '<i class="fas fa-check"></i> Enregistrer et continuer';
            saveVerificationBtn.style.backgroundColor = ''; // Retour au style par défaut
            saveVerificationBtn.style.fontSize = '';
            saveVerificationBtn.style.fontWeight = '';
            
            if (isLastVerif && !allCompleted) {
                console.log('⚠️ Dernière vérification mais des étapes restent à compléter - bouton normal affiché');
            }
        }
    }
}

// NOUVELLE FONCTIONNALITÉ : Sauvegarde automatique de la ronde en cours dans la base de données
async function sauvegarderRondeEnCours() {
    try {
        console.log('🔄 [AUTO-SAVE] Sauvegarde automatique de la ronde en cours...');
        
        // Récupérer les informations de l'utilisateur connecté
        const user = JSON.parse(localStorage.getItem('user') || '{}');
        const userId = user.id || user.userId;
        
        console.log('👤 [AUTO-SAVE DEBUG] Utilisateur:', user);
        console.log('👤 [AUTO-SAVE DEBUG] User ID:', userId);
        
        if (!userId) {
            console.warn('[AUTO-SAVE] Aucun utilisateur connecté trouvé');
            return;
        }
        
        // Récupérer les informations de la ronde
        const rondeIdLisible = localStorage.getItem('rondeActuelleIdLisible') || rondeId;
        const typeRondeId = localStorage.getItem('rondeActuelleTypeId');
        const typeRondeNom = localStorage.getItem('rondeActuelleTypeNom');
        const site = localStorage.getItem('rondeActuelleSite') || 'Non spécifié';
        const dateDebut = localStorage.getItem('rondeActuelleDateDebut');
        const heureDebut = localStorage.getItem('rondeActuelleHeureDebut');
        
        console.log('🔄 [AUTO-SAVE DEBUG] Données de ronde:');
        console.log('  - rondeIdLisible:', rondeIdLisible);
        console.log('  - typeRondeId:', typeRondeId);
        console.log('  - dateDebut:', dateDebut);
        console.log('  - heureDebut:', heureDebut);
        console.log('  - etapeNumero:', etapeNumero);
        console.log('  - verifNumero:', verifNumero);
        
        // Calculer la progression
        const progression = calculateProgression(etapesData, verificationsParEtape);
        console.log('📊 [AUTO-SAVE DEBUG] Progression calculée:', progression + '%');
        
        // Récupérer toutes les vérifications (fusion ID lisible + ID numérique)
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const verifsLisible = allVerifications[rondeIdLisible] || {};
        const verifsNum = allVerifications[rondeId] || {};
        const rondeVerifications = {};
        // Fusion profonde: étapes -> vérifs
        for (const [etape, v] of Object.entries(verifsNum)) {
            if (!rondeVerifications[etape]) rondeVerifications[etape] = {};
            Object.assign(rondeVerifications[etape], v || {});
        }
        for (const [etape, v] of Object.entries(verifsLisible)) {
            if (!rondeVerifications[etape]) rondeVerifications[etape] = {};
            Object.assign(rondeVerifications[etape], v || {});
        }
        
        // Log de debug supprimé
        
        // Fonction pour parser les dates françaises
        function parseDateFrancais(dateStr) {
            if (!dateStr || dateStr === 'null' || dateStr === 'undefined') {
                return new Date();
            }
            
            // Si c'est déjà un objet Date valide
            if (dateStr instanceof Date && !isNaN(dateStr)) {
                return dateStr;
            }
            
            // Si c'est une chaîne au format français dd/mm/yyyy
            if (typeof dateStr === 'string' && dateStr.includes('/')) {
                const parts = dateStr.split('/');
                if (parts.length === 3) {
                    const day = parseInt(parts[0], 10);
                    const month = parseInt(parts[1], 10) - 1; // Les mois commencent à 0
                    const year = parseInt(parts[2], 10);
                    
                    if (!isNaN(day) && !isNaN(month) && !isNaN(year)) {
                        return new Date(year, month, day);
                    }
                }
            }
            
            // Essayer de parser avec Date() standard
            const parsedDate = new Date(dateStr);
            if (!isNaN(parsedDate)) {
                return parsedDate;
            }
            
            // Fallback : date actuelle
            console.warn('⚠️ [DATE] Impossible de parser la date:', dateStr, '- utilisation de la date actuelle');
            return new Date();
        }

        // Préparer les données de la ronde
        const rondeData = {
            id_lisible: rondeIdLisible,
            user_id: userId,
            type_id: typeRondeId,
            date_debut: getLocalDateTime(), // Utiliser l'heure locale française
            date_fin: null, // null car la ronde est en cours
            statut: 'en_cours',
            commentaire: `Progression: ${progression}% - Étape ${etapeNumero}, Vérification ${verifNumero + 1}`,
            progression: progression,
            heure_debut: heureDebut && heureDebut !== 'null' && heureDebut !== 'undefined' ? heureDebut : null,
            heure_fin: null,
            derniere_etape: etapeNumero,
            derniere_verification: verifNumero,
            verifications_data: JSON.stringify(rondeVerifications)
        };
        
        // Log de données sensibles supprimé
        
        // Sauvegarder dans la base de données via IPC
        console.log('🔌 [AUTO-SAVE DEBUG] IPC disponible:', typeof window.electron !== 'undefined');
        console.log('🔌 [AUTO-SAVE DEBUG] window.electron.invoke disponible:', typeof window.electron?.invoke === 'function');
        
        if (window.electron && window.electron.invoke) {
            console.log('🔌 [AUTO-SAVE] Appel IPC...');
            const result = await window.electron.invoke('sauvegarder-ronde-en-cours', rondeData);
            
            console.log('📋 [AUTO-SAVE DEBUG] Résultat IPC:', result);
            
            if (result && result.success) {
                console.log('✅ [AUTO-SAVE] Ronde sauvegardée avec succès dans la base de données');
            } else {
                console.error('❌ [AUTO-SAVE] Erreur lors de la sauvegarde:', result?.error);
            }
        } else {
            console.warn('[AUTO-SAVE] IPC non disponible, sauvegarde locale uniquement');
        }
        
    } catch (error) {
        console.error('❌ [AUTO-SAVE] Erreur lors de la sauvegarde automatique:', error);
        console.error('❌ [AUTO-SAVE] Stack trace:', error.stack);
    }
}

// Fonction pour sauvegarder l'état de la ronde
function sauvegarderEtatRonde() {
    try {
        const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
        let ronde = rondes.find(r => r.id === rondeId);
        let idLisible = localStorage.getItem('rondeActuelleIdLisible');
        if (ronde) {
            ronde.dernierePosition = {
                etape: etapeNumero,
                verification: verifNumero
            };
            try {
            ronde.dateDernierAcces = getLocalDateTime();
            } catch (error) {
                console.warn('⚠️ [DATE] Erreur lors de la création de la date:', error);
                ronde.dateDernierAcces = getLocalDateTime();
            }
            // Calculer la progression depuis les vraies données Excel
            let totalVerifications = 0;
            let completedVerifications = 0;
            
            // Compter le total depuis Excel
            if (window.rondeStore && rondeStore.isReady() && rondeStore.data.excelData && rondeStore.data.excelData.verifications) {
                const excelVerifications = rondeStore.data.excelData.verifications;
                Object.keys(excelVerifications).forEach(etapeNum => {
                    const etapeVerifs = excelVerifications[etapeNum];
                    if (etapeVerifs) {
                        totalVerifications += Object.keys(etapeVerifs).length;
                    }
                });
            }
            
            // Compter les vérifications terminées/sautées
            const allVerifs = JSON.parse(localStorage.getItem('verifications') || '{}');
            const rondeVerifs = allVerifs[rondeId] || {};
            Object.keys(rondeVerifs).forEach(etapeKey => {
                const etapeVerifs = rondeVerifs[etapeKey] || {};
                Object.values(etapeVerifs).forEach(verif => {
                    if (verif.status === 'completed' || verif.status === 'skipped' || verif.status === 'Skip') {
                        completedVerifications++;
                    }
                });
            });
            
            ronde.progression = totalVerifications > 0 ? Math.round((completedVerifications / totalVerifications) * 100) : 0;
            if (!ronde.idLisible && idLisible) {
                ronde.idLisible = idLisible;
            }
            localStorage.setItem('rondes', JSON.stringify(rondes));
        }
    } catch (error) {
        console.error('Erreur lors de la sauvegarde de l\'état:', error);
    }
}

// Fonctions utilitaires pour les messages
function showStatusMessage(message, type = 'error') {
    // Supprimer l'ancienne alerte si elle existe
    const oldAlert = document.querySelector('.floating-alert');
    if (oldAlert) {
        oldAlert.remove();
    }

    // Créer la nouvelle alerte
    const alert = document.createElement('div');
    alert.className = `floating-alert ${type}`;
    
    // Définir l'icône selon le type
    let icon = 'exclamation-circle';
    if (type === 'success') icon = 'check-circle';
    if (type === 'warning') icon = 'exclamation-triangle';
    
    alert.innerHTML = `
        <i class="fas fa-${icon}"></i>
                <p>${message}</p>
    `;
    
    // Ajouter l'alerte au body
    document.body.appendChild(alert);
    
    // Afficher l'alerte
    setTimeout(() => {
        alert.style.display = 'flex';
    }, 100);
    
    // Supprimer l'alerte après l'animation
    setTimeout(() => {
        alert.remove();
    }, 3000);
}

function hideStatusMessage() {
    const statusMessage = document.getElementById('statusMessage');
    if (statusMessage) {
        statusMessage.style.display = 'none';
    }
}

function showError(message) {
    const errorPopup = document.getElementById('errorPopup');
    const errorMessage = document.getElementById('errorMessage');
    if (errorPopup && errorMessage) {
        errorMessage.textContent = message;
        errorPopup.classList.add('show');
    }
}

function hideError() {
    const errorPopup = document.getElementById('errorPopup');
    if (errorPopup) {
    errorPopup.classList.remove('show');
    }
}

function afficherErreur(message) {
    console.error(message);
    showError(message);
}

// Fonction pour générer dynamiquement le contenu des vérifications depuis Excel
function genererContenuVerificationDynamique() {
    const verificationBody = document.querySelector('.verification-body');
    if (!verificationBody) return;

    // Étape "Signature de fin de ronde" : toujours en dernière, dédiée à toute la ronde (pas à une vérification)
    if (isEtapeSignatureActive) {
        renderEtapeSignatureContent();
        return;
    }
    
    // Palette de couleurs cyclique (doit être accessible partout dans la fonction)
    const colorClasses = [
        'bloc-couleur-1', 'bloc-couleur-2', 'bloc-couleur-3', 
        'bloc-couleur-4', 'bloc-couleur-5', 'bloc-couleur-6',
        'bloc-couleur-7', 'bloc-couleur-8', 'bloc-couleur-9',
        'bloc-couleur-10', 'bloc-couleur-11', 'bloc-couleur-12',
        'bloc-couleur-13', 'bloc-couleur-14', 'bloc-couleur-15'
    ];

    // Vérifier s'il y a des questions spécifiques dans Excel pour cette étape/vérification
    const etapeVerifs = verificationsParEtape[etapeNumero];
    
    console.log('DEBUG genererContenuVerificationDynamique:', {
        etapeNumero,
        verifNumero,
        verificationsParEtape,
        etapeVerifs,
        etapeVerifsKeys: etapeVerifs ? Object.keys(etapeVerifs) : 'N/A'
    });
    
    // Ajuster l'indexation : URL utilise 0,1,2... mais les données utilisent 1,2,3...
    const actualVerifNumero = verifNumero + 1;
    const currentVerif = etapeVerifs && etapeVerifs[actualVerifNumero];
    
    console.log('DEBUG currentVerif:', currentVerif);
    
    // Cas : aucune vérification pour cette étape
    if (!currentVerif || !currentVerif.questionsList || currentVerif.questionsList.length === 0) {
    verificationBody.innerHTML = '';
        const alert = document.createElement('div');
        alert.className = 'floating-alert warning';
        alert.style.position = 'static';
        alert.style.margin = '48px auto';
        alert.style.animation = 'none';
        alert.innerHTML = `
            <i class="fas fa-exclamation-triangle"></i>
            <span>Aucune vérification n'est définie pour cette étape.<br>Veuillez vérifier la feuille <b>'Verifications'</b> du fichier de configuration.</span>
        `;
        verificationBody.appendChild(alert);
        
        // Déterminer si c'est la dernière vérification de la ronde avec logique améliorée
        // Utiliser la fonction utilitaire centralisée
        const isLastVerif = isLastVerification();
        
        const btn = document.createElement('button');
        btn.className = 'save-btn';
        btn.style.margin = '32px auto 0 auto';
        btn.style.display = 'block';
        if (isLastVerif) {
            btn.innerHTML = '<i class="fas fa-flag-checkered"></i> Aller à la synthèse';
            btn.style.backgroundColor = '#27ae60';
            btn.style.color = 'white';
            btn.style.fontWeight = 'bold';
            btn.onclick = () => { 
                console.log('🎯 Passage SPA vers synthèse/rapport');
                // Sauvegarder la fin de ronde avant de rediriger
                try {
                    const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
                    let ronde = rondes.find(r => r.id === rondeId);
                    if (ronde) {
                        const heureFin = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); // timeZone supprimé pour utiliser l'heure locale
                        ronde.heureFin = heureFin;
                        ronde.dateFin = getLocalDateTime();
                        ronde.statut = 'terminee';
                        ronde.progression = 100;
                        localStorage.setItem('rondes', JSON.stringify(rondes));
                        
                        // CORRECTION : Sauvegarder l'heure de fin dans le localStorage
                        localStorage.setItem('rondeActuelleHeureFin', heureFin);
                        localStorage.setItem('rondeHeureFin', heureFin);
                        localStorage.setItem('heureFin', heureFin);
                        
                        console.log('🎉 Ronde terminée et sauvegardée depuis contenu dynamique:', ronde);
                    }
                } catch (error) {
                    console.error('Erreur lors de la sauvegarde de fin de ronde:', error);
                }
                if (typeof showRapportView === 'function') {
                    console.log('[DEBUG] Tentative de sauvegarde du backup du store à la fin de la ronde');
                    // Sauvegarde du store dans le localStorage pour restauration rapide du rapport (exportForRapport)
                    if (window.rondeStore && window.rondeStore.exportForRapport) {
                        try {
                            const backup = window.rondeStore.exportForRapport(rondeId);
                            console.log('[DEBUG] Backup exportForRapport à sauvegarder :', backup);
                            localStorage.setItem('rondeStoreBackup', JSON.stringify(backup));
                            console.log('[SPA] Backup du store (exportForRapport) sauvegardé dans le localStorage');
                        } catch (e) {
                            console.warn('[SPA] Échec de la sauvegarde du backup du store (exportForRapport):', e);
                        }
                    } else {
                        console.error('[DEBUG] window.rondeStore ou exportForRapport non disponible au moment de la sauvegarde !');
                    }
                    showRapportView(); // SPA : affiche la vue rapport instantanément
                } else {
                    window.location.href = 'rapport_ronde.html'; // fallback legacy
                }
            };
        } else {
            btn.innerHTML = '<i class="fas fa-forward"></i> Passer à la vérification suivante';
            btn.onclick = () => { allerVerificationSuivante(); };
        }
        verificationBody.appendChild(btn);
        return false;
    }

    verificationBody.innerHTML = '';

    // Une seule section "Questions" avec toutes les questions dans l'ordre du fichier Excel
    // CORRECTION : Garder l'ordre d'origine du fichier Excel au lieu de trier par numéro
    const toutesQuestions = currentVerif.questionsList; // Pas de .sort(), on garde l'ordre Excel
    
    console.log('Questions dans l\'ordre d\'origine du fichier Excel:', toutesQuestions.map(q => ({
        numero: q.numero,
        titre: q.titre,
        type: q.type
    })));

    // SECTION UNIQUE : Toutes les questions dans l'ordre
    if (toutesQuestions.length > 0) {
        const sectionChoix = document.createElement('div');
        sectionChoix.className = 'verification-section equipment-states';
        const grid = document.createElement('div');
        grid.className = 'equipment-grid';
        // Helpers pour numéro d'affichage hiérarchique
        const mapConditions = (verificationsParEtape?.[etapeNumero]?.[verifNumero + 1]?.__conditions) || {};
        const getDisplayNumber = (q) => {
            // Retour au comportement d'origine (numéro entier + hiérarchie dynamique)
            const raw = String(q.numero);
            if (!/^\d+$/.test(raw)) return raw; // tolérance si historique non entier
            if (!q.showIf || !q.showIf.key) return raw;
            const parentNum = mapConditions[q.showIf.key] || null;
            if (!parentNum) return raw;
            let rank = 0;
            for (const x of toutesQuestions) {
                if (x.showIf && x.showIf.key === q.showIf.key) rank++;
                if (x === q) break;
            }
            return `${parentNum}.${rank}`;
        };

        toutesQuestions.forEach((question, idx) => {
            // ✅ DEBUG : Afficher la vraie numérotation des questions
            console.log(`🔍 [DEBUG] Question ${idx}: numero=${question.numero}, titre="${question.titre}", type=${question.type}`);
            
            // Couleurs uniformes selon le type de question
            let colorClass = '';
            if (question.type === 'choix') {
                colorClass = 'blue-item'; // Bleu pour les questions à choix
            } else if (question.type === 'mesure') {
                colorClass = 'green-item'; // Vert pour les questions de mesure
            } else if (question.type === 'commentaire') {
                colorClass = 'orange-item'; // Orange pour les commentaires
            } else if (question.type === 'texte_seul') {
                colorClass = 'texte-seul-item'; // Bloc texte seul (procédure, intro)
            }
            
            const section = document.createElement('div');
            section.className = `equipment-item ${colorClass}`;
            section.setAttribute('data-question-numero', question.numero);
            section.setAttribute('data-question-type', question.type);
            if (question.showIf && question.showIf.key) {
                section.setAttribute('data-show-if-key', question.showIf.key);
                section.setAttribute('data-show-if-values', (question.showIf.values || []).join('|'));
            }
            // Marquer les questions mères (ayant une conditionKey) pour le fallback DOM -> mapping
            if (question.conditionKey) {
                section.setAttribute('data-condition-key', question.conditionKey);
            }
            
            // Générer le contenu selon le type de question
            let sectionContent = '';
            
            // Miniature de la photo du point de contrôle (si disponible)
            const photoThumbnailHtml = question.photoPointPath ? `
                <div class="photo-thumbnail-container" 
                     data-photo-path="${question.photoPointPath.replace(/"/g,'&quot;')}"
                     data-question-numero="${question.numero}"
                     title="Cliquer pour agrandir">
                    <img src="" 
                         alt="Point de contrôle" 
                         class="photo-thumbnail"
                         style="display: none;">
                    <div class="photo-thumbnail-placeholder">
                        <i class="fas fa-image"></i>
                        <span class="loading-text">...</span>
                    </div>
                </div>
            ` : '';
            
            console.log(`[PHOTO THUMBNAIL] Question ${question.numero}: photoPointPath = "${question.photoPointPath || 'VIDE'}"`)

            const displayNumero = getDisplayNumber(question);
            // HTML pour le bouton d'observation (sauf pour texte_seul : bloc lecture seule)
            const observationHtml = question.type === 'texte_seul' ? '' : `
                <div class="question-observation-wrapper" data-obs-question="${question.numero}">
                    <button type="button" class="obs-toggle-btn" data-obs-toggle="${question.numero}" title="Ajouter une observation">
                        <i class="fas fa-edit"></i>
                    </button>
                    <div class="obs-field-container" id="obs-field-${question.numero}" style="display: none;">
                        <label class="obs-field-label">Observation optionnelle pour cette question</label>
                        <textarea class="question-observation-input" 
                                  data-obs-for="${question.numero}" 
                                  placeholder="Saisissez une observation complémentaire..."
                                  rows="2"
                                  autocomplete="off"></textarea>
                    </div>
                </div>
            `;

            // Bloc texte seul : si titre contient un retour à la ligne, 1re ligne = titre en-tête, le reste = corps (sans nouvelle colonne)
            // Convention "sans titre" : cellule qui COMMENCE par un saut de ligne (Alt+Entrée en 1er) → uniquement le corps (continuation)
            // Important : détecter le \n AVANT .trim() car trim() supprime les \n en début/fin
            let questionTitleHtml;
            let isTexteSeulSansTitre = false;
            if (question.type === 'texte_seul') {
                const raw0 = (question.titre || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
                const commenceParSautDeLigne = raw0.startsWith('\n');
                const raw = raw0.trim();
                const idx = raw.indexOf('\n');
                const titreLigne1 = commenceParSautDeLigne ? '' : (idx >= 0 ? raw.substring(0, idx).trim() : '');
                isTexteSeulSansTitre = commenceParSautDeLigne || !titreLigne1;
                const titreEscapedForHeader = titreLigne1.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                questionTitleHtml = isTexteSeulSansTitre ? '' : `<div class="equipment-title equipment-title--texte-seul"><div class="equipment-icon">${displayNumero}</div>${titreLigne1 ? `<span class="equipment-title-text">${titreEscapedForHeader}</span>` : ''}</div>`;
            } else {
                questionTitleHtml = `
                <div class="equipment-title">
                    <div class="equipment-icon">${displayNumero}</div>
                    <span class="equipment-title-text">${question.titre || `Question ${question.numero}`}</span>
                </div>
            `;
            }

            const cardVisualHtml = photoThumbnailHtml ? `<div class="equipment-card-visual">${photoThumbnailHtml}</div>` : '';
            const buildCard = (controlsHtml) => `
                <div class="equipment-card${question.type === 'texte_seul' ? ' equipment-card--texte-seul' + (isTexteSeulSansTitre ? ' equipment-card--texte-seul-sans-titre' : '') : ''}">
                    <div class="equipment-card-content">
                        ${questionTitleHtml}
                        ${controlsHtml}
                        ${observationHtml}
                    </div>
                    ${cardVisualHtml}
                </div>
            `;

            if (question.type === 'texte_seul') {
                // Bloc texte seul : 1re ligne = titre (en-tête), reste = corps ; reprendre exactement les sauts de ligne Excel
                const raw0 = (question.titre || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
                const commenceParSautDeLigne = raw0.startsWith('\n');
                const raw = raw0.trim();
                const idx = raw.indexOf('\n');
                const bodyRaw = commenceParSautDeLigne ? raw : (idx >= 0 ? raw.substring(idx + 1) : raw);
                const bodyEscaped = bodyRaw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                // Garder les \n dans le HTML : le CSS white-space: pre-line affichera les retours à la ligne comme dans Excel
                const texteSeulHtml = bodyRaw ? `<div class="texte-seul-body">${bodyEscaped}</div>` : '';
                sectionContent = buildCard(texteSeulHtml);
                if (isTexteSeulSansTitre) section.classList.add('texte-seul-sans-titre-item');
            } else if (question.type === 'choix') {
                // Question à choix multiples
                const dataQuestionValue = `choix-${question.numero}`;
                const radioGroupHtml = `
                    <div class="radio-group">
                        ${
                        (question.options.choix || []).map((choix, cidx) => {
                            // ✅ SOLUTION FINALE : Nom VRAIMENT unique avec index de la question
                            const radioName = `radio-q${question.numero}-idx${idx}-e${etapeNumero}-v${verifNumero}`;
                            const radioId = `choice-${question.numero}-${cidx}-${idx}`;
                            const dataQuestion = `choix-${question.numero}`;
                            
                            console.log(`🎯 [GÉNÉRATION] Question ${question.numero}, Option ${cidx}: name="${radioName}", id="${radioId}", data-question="${dataQuestion}"`);
                            
                            return `
                            <div class="radio-option">
                                <input type="radio" 
                                       name="${radioName}" 
                                       value="${choix}" 
                                       id="${radioId}" 
                                       data-question="${dataQuestion}" 
                                       data-question-numero="${question.numero}">
                                <label for="${radioId}">${choix}</label>
                            </div>
                            `;
                        }).join('')
                        }
                    </div>
                `;

                sectionContent = buildCard(radioGroupHtml);
                // (marquage déjà effectué plus haut si conditionKey présente)
            } else if (question.type === 'mesure') {
                // Question de mesure
                const dataQuestionValue = `mesure-${question.numero}`;
                
                // Vérifier s'il y a plusieurs unités à proposer
                let uniteHtml = '';
                if (question.options.multipleUnites && question.options.unites && question.options.unites.length > 1) {
                    // Afficher un select déroulant pour choisir l'unité
                    uniteHtml = `
                        <select class="unit-select" data-unit-for="mesure-${question.numero}" data-question-numero="${question.numero}">
                            ${question.options.unites.map((unite, idx) => 
                                `<option value="${unite}" ${idx === 0 ? 'selected' : ''}>${unite}</option>`
                            ).join('')}
                        </select>
                    `;
                } else {
                    // Affichage classique avec unité fixe
                    uniteHtml = `<span class="level-unit">${question.options.unite || ''}</span>`;
                }
                
                const levelHtml = `
                    <div class="level-input-group">
                        <input type="number" id="dynamic-measure-${question.numero}" class="level-input dynamic-input" placeholder="0" data-question="${dataQuestionValue}" data-question-numero="${question.numero}">
                        ${uniteHtml}
                    </div>
                `;

                sectionContent = buildCard(levelHtml);
            } else if (question.type === 'commentaire') {
                // Question de commentaire
                const dataQuestionValue = `commentaire-${question.numero}`;
                const commentContent = `
                    <div class="comment-input-group">
                        <textarea id="dynamic-comment-${question.numero}" class="comment-input dynamic-input" placeholder="Saisissez vos observations ici..." rows="4" data-question="${dataQuestionValue}" data-question-numero="${question.numero}"></textarea>
                    </div>
                `;

                sectionContent = buildCard(commentContent);
            }
            
            // Injecter le contenu
            section.innerHTML = sectionContent;

            // (suppression totale du marquage conditionnel)
            grid.appendChild(section);
        });

        // L'évaluation initiale sera faite APRÈS insertion du DOM (voir plus bas)

        // SUPPRESSION DES ÉVÉNEMENTS REDONDANTS
        // Les événements sont maintenant gérés uniquement par initializeDynamicFormEvents()
        // pour éviter les conflits et doubles écouteurs entre radio buttons
        
        sectionChoix.appendChild(grid);
        verificationBody.appendChild(sectionChoix);

        // Signature opérateur en fin de vérification (si signature_fin = oui dans Excel)
        if (currentVerif.signatureRequired) {
            const signed = verificationActuelle && verificationActuelle.operatorSignature && verificationActuelle.operatorSignature.dataUrl;
            const operatorName = (function() {
                try {
                    const u = JSON.parse(localStorage.getItem('user') || '{}');
                    return (u.prenom && u.nom) ? (u.prenom + ' ' + u.nom) : (u.email || '');
                } catch (e) { return ''; }
            })();
            const signatureSection = document.createElement('div');
            signatureSection.className = 'signature-operator-section';
            signatureSection.innerHTML = `
                <div class="signature-operator-block">
                    <h4 class="signature-operator-title"><i class="fas fa-signature"></i> Signature de l'opérateur</h4>
                    ${signed ? `
                    <div class="signature-signed-state">
                        <img src="${verificationActuelle.operatorSignature.dataUrl}" alt="Signature" class="signature-thumbnail">
                        <p class="signature-meta">Signé le ${verificationActuelle.operatorSignature.date ? new Date(verificationActuelle.operatorSignature.date).toLocaleString('fr-FR') : ''}${verificationActuelle.operatorSignature.operatorName ? ' par ' + verificationActuelle.operatorSignature.operatorName : ''}</p>
                    </div>
                    ` : `
                    <div class="signature-pad-wrap">
                        <canvas id="operatorSignatureCanvas" class="signature-canvas" width="400" height="160" style="touch-action: none;"></canvas>
                        <div class="signature-actions">
                            <button type="button" class="action-btn secondary" id="signatureClearBtn"><i class="fas fa-eraser"></i> Effacer</button>
                            <button type="button" class="action-btn primary" id="signatureConfirmBtn"><i class="fas fa-check"></i> Valider la signature</button>
                        </div>
                    </div>
                    `}
                </div>
            `;
            verificationBody.appendChild(signatureSection);
            if (!signed) initOperatorSignaturePad();
        }

    // Évaluation conditionnelle initiale (multi-niveaux)
    setTimeout(() => { if (typeof evaluateConditionalQuestions === 'function') { evaluateConditionalQuestions(); updateQuestionCounter(); } }, 0);

        // Rafraîchir l'état des icônes photo point juste après insertion
        try {
            if (typeof refreshPhotoPointIcons === 'function') {
                // Un seul rafraîchissement désormais (les autres sources appellent déjà si besoin)
                refreshPhotoPointIcons();
            }
    } catch (e) { console.warn('[PHOTO POINT] Refresh initial échoué:', e); }

        // Ajuster la largeur des badges numérotés selon le nombre de chiffres
        try {
            const icons = sectionChoix.querySelectorAll('.equipment-icon');
            icons.forEach(icon => {
                const txt = (icon.textContent || '').trim();
                if (/^\d+$/.test(txt)) {
                    if (txt.length === 2) {
                        icon.classList.add('multi-digit');
                    } else if (txt.length >= 3) {
                        icon.classList.add('triple-digit');
                    }
                }
            });
        } catch (e) {
            console.warn('Ajustement badges multi-digit échoué:', e);
        }
    }

    // Section des boutons photo/image
    const photoButtonsSection = document.createElement('div');
    photoButtonsSection.className = 'verification-section photo-buttons-section';
    photoButtonsSection.innerHTML = `
        <div class="section-content">
            <div class="observations-buttons">
                <button class="obs-btn" id="takePhotoBtn">
                    <i class="fas fa-camera"></i>
                    Photo
            </button>
                <button class="obs-btn" id="attachImageBtn">
                    <i class="fas fa-image"></i>
                    Joindre une image
            </button>
            </div>
        </div>
    `;
    verificationBody.appendChild(photoButtonsSection);

    // Section observation générale (discrète avec icône)
    const observationsSection = document.createElement('div');
    observationsSection.className = 'verification-section observations-section';
    observationsSection.innerHTML = `
        <div class="section-header" style="display: flex; align-items: center; gap: 8px; cursor: pointer;" id="obsGeneralToggle">
            <i class="fas fa-comment-alt" style="color: #64748b; font-size: 1.1rem;"></i>
            <h3 class="section-title" style="margin: 0; color: #64748b; font-size: 0.95rem;">Observation générale</h3>
            <i class="fas fa-chevron-down" id="obsGeneralChevron" style="margin-left: auto; color: #64748b; font-size: 0.8rem; transition: transform 0.2s;"></i>
        </div>
        <div class="section-content" id="obsGeneralContent" style="display: none; margin-top: 12px;">
            <textarea 
                id="observationText" 
                class="observation-textarea" 
                placeholder="Saisissez vos observations générales pour cette vérification..."
                rows="3"
                style="width: 100%; padding: 10px; border: 1.5px solid #cbd5e1; border-radius: 8px; font-size: 0.95rem; font-family: inherit; resize: vertical; min-height: 60px;"></textarea>
        </div>
    `;
    verificationBody.appendChild(observationsSection);

    // Toggle pour afficher/masquer l'observation générale
    const obsToggle = document.getElementById('obsGeneralToggle');
    const obsContent = document.getElementById('obsGeneralContent');
    const obsChevron = document.getElementById('obsGeneralChevron');
    if (obsToggle && obsContent && obsChevron) {
        obsToggle.addEventListener('click', () => {
            const isVisible = obsContent.style.display !== 'none';
            obsContent.style.display = isVisible ? 'none' : 'block';
            obsChevron.style.transform = isVisible ? 'rotate(0deg)' : 'rotate(180deg)';
            
            // Si on ouvre et qu'il y a déjà du texte, focus sur le textarea
            if (!isVisible && document.getElementById('observationText')?.value) {
                setTimeout(() => {
                    document.getElementById('observationText')?.focus();
                }, 100);
            }
        });
    }

    // Réinitialiser les événements pour les nouveaux éléments
    initializeDynamicFormEvents();
    // Ajout pour activer les boutons photo/image
    initCameraEvents();
    // Activer les icônes de photo de point de contrôle
    initPhotoPointIcons();
    // Initialiser les événements des observations par question
    initQuestionObservationEvents();
    // Initialiser le lightbox pour les miniatures de photos
    initPhotoThumbnailLightbox();
    // Ajouter le compteur de questions au titre
    updateQuestionCounter();
    
    // Initialiser l'état des questions déjà répondues (avec délai pour laisser le temps au chargement)
    setTimeout(() => {
        initializeQuestionStates();
        updateQuestionCounter(); // Mettre à jour le compteur après initialisation
        
        // NOUVELLE FONCTIONNALITÉ : Validation des noms de boutons radio (DEBUG SEULEMENT - SANS ÉCOUTEURS)
        console.log('🔍 [DEBUG] Validation des noms de boutons radio...');
        const radioNames = new Set();
        const radioGroups = {};
        
        // Collecter tous les radios et grouper par name (SANS ajouter d'écouteurs)
        document.querySelectorAll('input[type="radio"]').forEach(radio => {
            const name = radio.name;
            const questionId = radio.getAttribute('data-question');
            
            radioNames.add(name);
            
            if (!radioGroups[name]) {
                radioGroups[name] = [];
            }
            radioGroups[name].push(radio);
            
            // PAS d'écouteur ici - pour éviter les conflits avec initializeDynamicFormEvents()
        });
        
        console.log(`🔍 [DEBUG] ${radioNames.size} groupes de radios trouvés:`, Array.from(radioNames));
        
        // Vérifier qu'il n'y a pas de conflits
        Object.entries(radioGroups).forEach(([name, radios]) => {
            const questions = new Set(radios.map(r => r.getAttribute('data-question')));
            console.log(`📻 [GROUPE] "${name}": ${radios.length} radios, ${questions.size} question(s)`);
            
            if (questions.size > 1) {
                console.error(`❌ [CONFLIT DÉTECTÉ] Le groupe "${name}" contient des radios de plusieurs questions:`, 
                    Array.from(questions));
            }
        });
    }, 100);
    
    return true;
}

/**
 * Initialise les icônes photo des points de contrôle
 */
function initPhotoPointIcons() {
    // Initialiser la lightbox (fermeture)
    (function setupLightboxClose(){
        const closeBtn = document.getElementById('closePointLightboxBtn');
        const lightbox = document.getElementById('image-lightbox');
        if (closeBtn && lightbox && !closeBtn.dataset.bound) {
            closeBtn.dataset.bound = '1';
            closeBtn.addEventListener('click', () => lightbox.style.display = 'none');
            lightbox.addEventListener('click', (e) => { if (e.target === lightbox) lightbox.style.display = 'none'; });
        }
    })();

    refreshPhotoPointIcons();

    // Délégation unique pour les clics sur icônes actives
    if (!document.body.dataset.photoPointDelegated) {
        document.body.dataset.photoPointDelegated = '1';
        document.body.addEventListener('click', async (e) => {
            const icon = e.target.closest && e.target.closest('.photo-point-icon.active');
            if (!icon) return;
            e.stopPropagation();
            const numero = icon.getAttribute('data-photo-question-numero');
            const pathAttr = icon.getAttribute('data-photo-point-path');
            let questionObj = null;
            const etapeVerifs = verificationsParEtape[etapeNumero];
            const currentVerif = etapeVerifs && etapeVerifs[verifNumero + 1];
            if (currentVerif) {
                questionObj = (currentVerif.questionsList || []).find(q => String(q.numero) === String(numero));
            }
            const finalPath = (questionObj && questionObj.photoPointPath) || pathAttr;
            if (!finalPath) return;
            try {
                const dataUrl = await chargerPhotoPoint(finalPath);
                if (dataUrl) {
                    const lb = document.getElementById('image-lightbox');
                    const lbImg = document.getElementById('lightbox-img');
                    if (lb && lbImg) {
                        lbImg.src = dataUrl;
                        lb.style.display = 'flex';
                    }
                } else {
                    console.warn('[PHOTO POINT] Impossible de charger l\'image:', finalPath);
                    // Optionnel : afficher un message à l'utilisateur
                    if (window.showNotification) {
                        window.showNotification('Impossible de charger la photo du point de contrôle', 'warning');
                    }
                }
            } catch(err) {
                console.warn('[PHOTO POINT] Erreur affichage image:', err);
                // Optionnel : afficher un message à l'utilisateur
                if (window.showNotification) {
                    window.showNotification('Erreur lors du chargement de la photo', 'error');
                }
            }
        });
    }
}

function refreshPhotoPointIcons() {
    if (!window.__PHOTO_POINT_CTRL) window.__PHOTO_POINT_CTRL = {};
    const alreadyLogged = window.__PHOTO_POINT_CTRL.didFirstRefresh;
    unifyPhotoPointProperties();
    const etapeVerifs = verificationsParEtape[etapeNumero];
    const currentVerif = etapeVerifs && etapeVerifs[verifNumero + 1];
    const questionsList = currentVerif ? (currentVerif.questionsList || []) : [];
    const byNumero = {};
    questionsList.forEach(q => { byNumero[String(q.numero)] = q; });
    document.querySelectorAll('.photo-point-icon').forEach(icon => {
        const num = icon.getAttribute('data-photo-question-numero');
        const q = byNumero[num];
        if (q && q.photoPointPath) {
            icon.classList.remove('inactive');
            icon.classList.add('active');
            icon.setAttribute('data-photo-point-path', q.photoPointPath);
            icon.title = 'Voir la photo du point de contrôle';
        } else {
            icon.classList.remove('active');
            icon.classList.add('inactive');
            icon.removeAttribute('data-photo-point-path');
            icon.title = 'Aucune photo disponible pour ce point';
        }
    });
    // Log synthétique
    try {
        if (!alreadyLogged && ipcRenderer) {
            const activeCount = document.querySelectorAll('.photo-point-icon.active').length;
            ipcRenderer.send('photo-point-log', { step: etapeNumero, verif: verifNumero + 1, question: 'ALL', status: `REFRESH:${activeCount}` });
            window.__PHOTO_POINT_CTRL.didFirstRefresh = true;
        }
    } catch(_){ }

// ============================ NOUVELLE METHODE ALTERNATIVE PHOTO POINT ============================
// Si aucune icône active détectée, on tente une récupération alternative centrée sur les colonnes Excel
async function ensurePhotoPointIconsFallback() {
    try {
        // Vérifier si on a déjà des actives
        const activeNow = document.querySelectorAll('.photo-point-icon.active').length;
        if (activeNow > 0) return; // déjà ok

        // Extraire brute toutes les questions visibles et relire leur contenu titre pour détecter pattern chemin
        const iconCandidates = Array.from(document.querySelectorAll('.photo-point-icon'));
        if (iconCandidates.length === 0) return;

        // Heuristique: re-parcourir verificationsParEtape brut si jamais la reconstruction secondaire a écrasé
        const etapeDataSet = verificationsParEtape[etapeNumero];
        const fullVerif = etapeDataSet && etapeDataSet[verifNumero + 1];
        if (!fullVerif) return;
        const rawQuestions = fullVerif.questionsList || [];

        // Détecter colonnes possibles directement depuis rawQuestions (elles portent peut-être photoPointPath null mais contiennent un champ caché)
        rawQuestions.forEach(q => {
            if (q && !q.photoPointPath) {
                // Essayer de récupérer un attribut sauvegardé temporairement dans localStorage (plan B)
                const altKey = `photoPointPath-e${etapeNumero}-v${verifNumero+1}-q${q.numero}`;
                const stored = localStorage.getItem(altKey);
                if (stored) q.photoPointPath = stored;
            } else if (q && q.photoPointPath) {
                // Sauvegarder pour usage futur
                const altKey = `photoPointPath-e${etapeNumero}-v${verifNumero+1}-q${q.numero}`;
                localStorage.setItem(altKey, q.photoPointPath);
            }
        });

        // Deuxième passage: tenter lecture directe via IPC (NOUVEAU canal) si chemin relatif fichier Excel
        for (const q of rawQuestions) {
            if (!q.photoPointPath && typeof q.titre === 'string') {
                // Si le titre contient un motif [PHOTO=...]
                const match = q.titre.match(/\[PHOTO=(.+?)\]/i);
                if (match) {
                    q.photoPointPath = match[1].trim();
                }
            }
        }

        // Appliquer sur DOM
        iconCandidates.forEach(icon => {
            const num = icon.getAttribute('data-photo-question-numero');
            const q = rawQuestions.find(r => String(r.numero) === String(num));
            if (q && q.photoPointPath) {
                icon.classList.remove('inactive');
                icon.classList.add('active');
                icon.setAttribute('data-photo-point-path', q.photoPointPath);
                icon.title = 'Voir la photo du point de contrôle';
            }
        });

        const activeAfter = document.querySelectorAll('.photo-point-icon.active').length;
        if (ipcRenderer) ipcRenderer.send('photo-point-log', { step: etapeNumero, verif: verifNumero + 1, question: 'ALL', status: `FALLBACK:${activeAfter}` });
    } catch (err) {
        console.warn('[PHOTO POINT][FALLBACK] Erreur:', err);
    }
}

// Hook fallback désormais conditionnel: uniquement si 0 actives initialement
(() => {
    try {
        const initialActive = document.querySelectorAll('.photo-point-icon.active').length;
        if (initialActive === 0) {
            setTimeout(() => { ensurePhotoPointIconsFallback(); }, 300);
            setTimeout(() => { ensurePhotoPointIconsFallback(); }, 1200);
        }
    } catch(_){}
})();

// Injection depuis le store principal si la reconstruction a perdu les chemins (désormais silencieuse si 0)
if (!window.__PHOTO_POINT_CTRL) {
    window.__PHOTO_POINT_CTRL = { injectedOnce:false, dumpKeys:new Set(), verbose:false };
}
function forceInjectPhotoPointFromExcel() {
    try {
        // Une seule vraie tentative utile; les suivantes sortent immédiatement
        if (window.__PHOTO_POINT_CTRL.injectedOnce) return;
        const storeVerifs = (window.rondeStore && window.rondeStore.data && window.rondeStore.data.excelData && window.rondeStore.data.excelData.verifications) || {};
        let injected = 0;
        for (const eKey of Object.keys(storeVerifs)) {
            const eObj = storeVerifs[eKey];
            for (const vKey of Object.keys(eObj||{})) {
                const vObj = eObj[vKey];
                const qList = (vObj && vObj.questionsList) || [];
                for (const qs of qList) {
                    const target = verificationsParEtape[eKey] && verificationsParEtape[eKey][vKey] && (verificationsParEtape[eKey][vKey].questionsList || []).find(q => String(q.numero) === String(qs.numero));
                    if (target && !target.photoPointPath && qs.photoPointPath) {
                        target.photoPointPath = qs.photoPointPath;
                        target.photo_point_de_controle = qs.photoPointPath;
                        injected++;
                    }
                }
            }
        }
        window.__PHOTO_POINT_CTRL.injectedOnce = true; // On ne réessaie plus
        if (injected > 0) {
            if (ipcRenderer) ipcRenderer.send('photo-point-log', { step: etapeNumero, verif: verifNumero+1, question: 'ALL', status: `INJECT:${injected}` });
            refreshPhotoPointIcons();
        } else {
            // Silence si 0 pour éviter le spam; activer verbose pour le voir
            if (window.__PHOTO_POINT_CTRL.verbose && ipcRenderer) {
                ipcRenderer.send('photo-point-log', { step: etapeNumero, verif: verifNumero+1, question: 'ALL', status: 'INJECT:0' });
            }
        }
    } catch(e) { console.warn('[PHOTO POINT][INJECT] Erreur:', e); }
}

// Une seule planification rapide suffit; les autres sont supprimées
setTimeout(forceInjectPhotoPointFromExcel, 120);

// Stub pour éviter l'erreur ReferenceError: dragEvent is not defined
if (!window.dragEvent) {
    window.dragEvent = function(){ /* noop stub */ };
}

// ============================ DIAGNOSTIC PROFOND ============================
function dumpQuestionsDiagnostic() {
    try {
    if (!window.__PHOTO_POINT_CTRL) window.__PHOTO_POINT_CTRL = {};
    if (!window.__PHOTO_POINT_CTRL.dumpKeys) window.__PHOTO_POINT_CTRL.dumpKeys = new Set();
    const keyScope = `e${etapeNumero}v${verifNumero+1}`;
    if (window.__PHOTO_POINT_CTRL.dumpKeys.has(keyScope)) return; // déjà fait
    window.__PHOTO_POINT_CTRL.dumpKeys.add(keyScope);
        const etapeVerifs = verificationsParEtape[etapeNumero];
        const currentVerif = etapeVerifs && etapeVerifs[verifNumero + 1];
        if (!currentVerif) {
            if (ipcRenderer) ipcRenderer.send('photo-point-log', { step: etapeNumero, verif: verifNumero + 1, question: 'DUMP', status: 'NO_VERIF' });
            return;
        }
        const list = currentVerif.questionsList || [];
        list.forEach(q => {
            const keys = Object.keys(q);
            const candidate = q.photo_point_de_controle || q.photoPointPath || q.photoPoint || '';
            if (ipcRenderer) ipcRenderer.send('photo-point-log', { step: etapeNumero, verif: verifNumero + 1, question: q.numero, status: 'DUMP', path: candidate || '-' });
            if (ipcRenderer && window.__PHOTO_POINT_CTRL.verbose) {
                ipcRenderer.send('photo-point-log', { step: etapeNumero, verif: verifNumero + 1, question: q.numero, status: 'KEYS', path: keys.join(',') });
            }
        });
    } catch (e) {
        console.warn('[PHOTO POINT][DUMP] Erreur:', e);
    }
}

// Normalise et recopie toute propriété ressemblant à la colonne photo vers photoPointPath
function unifyPhotoPointProperties() {
    try {
        const normalize = k => (k||'').toString().trim().toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g,'');
        const etapeVerifs = verificationsParEtape[etapeNumero];
        const currentVerif = etapeVerifs && etapeVerifs[verifNumero + 1];
        if (!currentVerif) return;
        let updates = 0;
        (currentVerif.questionsList||[]).forEach(q => {
            if (!q) return;
            if (!q.photoPointPath && q.photo_point_de_controle) q.photoPointPath = q.photo_point_de_controle;
            if (!q.photo_point_de_controle && q.photoPointPath) q.photo_point_de_controle = q.photoPointPath;
            if (!q.photoPointPath) {
                for (const key of Object.keys(q)) {
                    const nk = normalize(key);
                    if (nk.includes('photo') && nk.includes('point') && q[key]) {
                        q.photoPointPath = q[key];
                        q.photo_point_de_controle = q[key];
                        updates++;
                        break;
                    }
                }
            }
        });
        if (updates && ipcRenderer) ipcRenderer.send('photo-point-log', { step: etapeNumero, verif: verifNumero + 1, question: 'ALL', status: `UNIFY:${updates}` });
    } catch(e) { console.warn('[PHOTO POINT][UNIFY] Erreur:', e); }
}

// Tentative d'injection manuelle (table de correspondance configurable si besoin)
const PHOTO_POINT_MANUAL_MAP = window.PHOTO_POINT_MANUAL_MAP || {};
function applyManualPhotoMap() {
    try {
        if (!PHOTO_POINT_MANUAL_MAP || Object.keys(PHOTO_POINT_MANUAL_MAP).length === 0) return;
        const etapeVerifs = verificationsParEtape[etapeNumero];
        const currentVerif = etapeVerifs && etapeVerifs[verifNumero + 1];
        if (!currentVerif) return;
        currentVerif.questionsList.forEach(q => {
            const key = `e${etapeNumero}v${verifNumero+1}q${q.numero}`;
            if (PHOTO_POINT_MANUAL_MAP[key]) {
                q.photoPointPath = PHOTO_POINT_MANUAL_MAP[key];
                q.photo_point_de_controle = PHOTO_POINT_MANUAL_MAP[key];
            }
        });
        refreshPhotoPointIcons();
        ensurePhotoPointIconsFallback();
    } catch(e) { console.warn('[PHOTO POINT][MANUAL MAP] Erreur:', e); }
}

// Lancer un dump après chargement
setTimeout(dumpQuestionsDiagnostic, 400); // Une seule exécution
setTimeout(applyManualPhotoMap, 480);

// ============================ SYSTEME PASTILLES NOUVELLE GENERATION ============================
// Générateur alternatif (si l'ancien flux ne détecte rien) : crée les pastilles via photoPointPath déjà détecté
function genererContenuVerificationDynamiqueSimple() {
    const verificationBody = document.querySelector('.verification-body');
    if (!verificationBody) return;
    const etapeVerifs = verificationsParEtape[etapeNumero];
    const currentVerif = etapeVerifs && etapeVerifs[verifNumero + 1];
    if (!currentVerif) {
        verificationBody.innerHTML = '<div style="padding:32px;color:#b91c1c">Aucune vérification disponible.</div>';
        return;
    }
    const questions = currentVerif.questionsList || [];
    // Backward compat: uniformiser propriété photoPointPath -> photo_point_de_controle
    questions.forEach(q => {
        if (!q.photo_point_de_controle && q.photoPointPath) q.photo_point_de_controle = q.photoPointPath;
    });
    verificationBody.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'verification-section equipment-states';
    const grid = document.createElement('div');
    grid.className = 'equipment-grid';
    questions.forEach((q, idx) => {
        const hasPhoto = !!(q.photo_point_de_controle && String(q.photo_point_de_controle).trim());
        const item = document.createElement('div');
        item.className = 'equipment-item';
        item.setAttribute('data-question-numero', q.numero);
        const pastille = `<span class="photo-point-icon ${hasPhoto ? 'active' : 'inactive'}" data-photo-question-numero="${q.numero}" data-photo-point-path="${hasPhoto ? q.photo_point_de_controle.replace(/\"/g,'&quot;') : ''}" title="${hasPhoto ? 'Voir la photo du point de contrôle' : 'Aucune photo configurée'}"><i class="fas fa-map-marker-alt"></i></span>`;
        let content = '';
        if (q.type === 'choix') {
            content = `<div class="equipment-title"><div class="equipment-icon ${getDigitClass(q.numero)}">${q.numero}</div><span class="equipment-title-text">${q.titre || 'Question '+q.numero}</span>${pastille}</div><div class="radio-group">${(q.options.choix||[]).map((c,i)=>`<div class='radio-option'><input type='radio' name='radio-q${q.numero}-i${i}' value='${c}' data-question='choix-${q.numero}'><label>${c}</label></div>`).join('')}</div>`;
        } else if (q.type === 'mesure') {
            // Vérifier s'il y a plusieurs unités à proposer
            let uniteHtml = '';
            if (q.options.multipleUnites && q.options.unites && q.options.unites.length > 1) {
                // Afficher un select déroulant pour choisir l'unité
                const optionsHtml = q.options.unites.map((unite, idx) => 
                    `<option value="${unite}" ${idx === 0 ? 'selected' : ''}>${unite}</option>`
                ).join('');
                uniteHtml = `<select class="unit-select" data-unit-for="mesure-${q.numero}" data-question-numero="${q.numero}">${optionsHtml}</select>`;
            } else {
                // Affichage classique avec unité fixe
                uniteHtml = `<span class='level-unit'>${q.options.unite||''}</span>`;
            }
            content = `<div class="equipment-title"><div class="equipment-icon ${getDigitClass(q.numero)}">${q.numero}</div><span class="equipment-title-text">${q.titre || 'Question '+q.numero}</span>${pastille}</div><div class='level-input-group'><input type='number' class='level-input dynamic-input' data-question='mesure-${q.numero}' data-question-numero='${q.numero}' placeholder='0'>${uniteHtml}</div>`;
        } else if (q.type === 'texte_seul') {
            const raw0 = (q.titre || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
            const commenceParSautDeLigne = raw0.startsWith('\n');
            const raw = raw0.trim();
            const idx = raw.indexOf('\n');
            const titreLigne1 = commenceParSautDeLigne ? '' : (idx >= 0 ? raw.substring(0, idx).trim() : '');
            const bodyRaw = commenceParSautDeLigne ? raw : (idx >= 0 ? raw.substring(idx + 1) : raw);
            const bodyEscaped = (bodyRaw || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            const isSansTitre = commenceParSautDeLigne || !titreLigne1;
            if (isSansTitre) {
                content = `<div class="equipment-card equipment-card--texte-seul equipment-card--texte-seul-sans-titre"><div class="equipment-card-content"><div class="texte-seul-body">${bodyRaw ? bodyEscaped : ''}</div></div></div>`;
            } else {
                const titreEscaped = titreLigne1.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
                content = `<div class="equipment-title"><div class="equipment-icon ${getDigitClass(q.numero)}">${q.numero}</div><span class="equipment-title-text">${titreEscaped}</span>${pastille}</div><div class="texte-seul-body">${bodyRaw ? bodyEscaped : ''}</div>`;
            }
        } else { // commentaire
            content = `<div class="equipment-title"><div class="equipment-icon ${getDigitClass(q.numero)}">${q.numero}</div><span class="equipment-title-text">${q.titre || 'Question '+q.numero}</span>${pastille}</div><div class='comment-input-group'><textarea class='comment-input dynamic-input' rows='3' data-question='commentaire-${q.numero}' data-question-numero='${q.numero}' placeholder='Saisissez vos observations...'></textarea></div>`;
        }
        item.innerHTML = content;
        grid.appendChild(item);
    });
    wrap.appendChild(grid);
    verificationBody.appendChild(wrap);
    // Activer/déléguer les pastilles
    initPhotoPointIcons(); // refresh inclus dans initPhotoPointIcons()
}

// Interface publique d'affichage (utilisée par bouton généré dans description utilisateur)
async function afficherPhotoPointControle(photoPath, titre) {
    try {
        if (!photoPath) return;
        const dataUrl = await chargerPhotoPoint(photoPath);
        const lb = document.getElementById('image-lightbox');
        const lbImg = document.getElementById('lightbox-img');
        if (lb && lbImg && dataUrl) {
            lbImg.src = dataUrl;
            lb.style.display = 'flex';
        }
    } catch(e) {
        console.warn('[PHOTO POINT] Impossible d\'afficher', photoPath, e);
    }
}
}

/**
 * Charge une photo de point de contrôle (fichier local) et retourne un DataURL (mise en cache simple)
 */
const _photoPointCache = new Map();
async function chargerPhotoPoint(filePath) {
    if (!filePath) return null;
    
    // Nettoyer le chemin de caractères parasites (même nettoyage côté frontend)
    let cleanPath = filePath.toString().trim();
    cleanPath = cleanPath
        .replace(/^[\u2039\u203A\u201C\u201D\u2018\u2019\u00AB\u00BB\uFEFF\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2500-\u257F]+/, '') // Début
        .replace(/[\u2039\u203A\u201C\u201D\u2018\u2019\u00AB\u00BB\uFEFF\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2500-\u257F]+$/, '') // Fin
        .replace(/^["'`‹›«»""'']+/, '') // Guillemets début
        .replace(/["'`‹›«»""'']+$/, ''); // Guillemets fin
    
    // Vérifier le cache mais permettre de forcer le rechargement si nécessaire
    // Le cache est utile pour éviter de recharger la même image plusieurs fois
    // mais on peut le vider si le chemin change
    if (_photoPointCache.has(cleanPath)) {
        const cached = _photoPointCache.get(cleanPath);
        console.log(`[PHOTO POINT] Utilisation cache pour: ${cleanPath}`);
        return cached;
    }
    
    try {
        // PRIORITÉ 1 : Si c'est un chemin local (commence par C:\, D:\, etc.), charger directement depuis le système de fichiers
        const isLocalPath = /^[a-zA-Z]:[\\/]/.test(cleanPath);
        if (isLocalPath && window.ipcRenderer) {
            console.log('[PHOTO POINT] Chemin local détecté, chargement direct depuis fichiers:', cleanPath);
            try {
                const dataUrl = await ipcRenderer.invoke('get-photo-data-url', cleanPath);
                if (dataUrl && typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
                    _photoPointCache.set(cleanPath, dataUrl);
                    console.log('[PHOTO POINT] Image chargée depuis système de fichiers avec succès');
                    return dataUrl;
                } else {
                    console.warn('[PHOTO POINT] Réponse invalide depuis get-photo-data-url:', dataUrl);
                }
            } catch (fsError) {
                console.warn('[PHOTO POINT] Erreur chargement depuis fichiers, fallback vers MinIO:', fsError);
            }
        }
        
        // PRIORITÉ 2 : Utiliser MinIO pour récupérer l'image du point de contrôle (si pas de chemin local)
        if (window.ipcRenderer) {
            console.log('[PHOTO POINT] Tentative de chargement depuis MinIO:', cleanPath);
            
            // Extraire les informations du chemin pour construire la requête MinIO
            const pathParts = cleanPath.split('\\');
            const filename = pathParts[pathParts.length - 1];
            
            // Récupérer l'ID du type de ronde de différentes sources
            let typeRondeId = null;
            
            // 1. Essayer de récupérer depuis rondeActuelleType
            try {
                const typeRonde = JSON.parse(localStorage.getItem('rondeActuelleType') || '{}');
                if (typeRonde && typeRonde.id) {
                    typeRondeId = typeRonde.id;
                    console.log(`[PHOTO POINT] ID trouvé dans rondeActuelleType: ${typeRondeId}`);
                }
            } catch (e) {
                console.warn('[PHOTO POINT] Erreur récupération rondeActuelleType:', e);
            }
            
            // 2. Si pas trouvé, essayer rondeStore
            if (!typeRondeId && window.rondeStore && rondeStore.isReady()) {
                try {
                    typeRondeId = rondeStore.data.typeRonde.id;
                    console.log(`[PHOTO POINT] ID trouvé dans rondeStore: ${typeRondeId}`);
                } catch (e) {
                    console.warn('[PHOTO POINT] Erreur récupération rondeStore:', e);
                }
            }
            
            // 3. Si toujours pas trouvé, essayer localStorage
            if (!typeRondeId) {
                typeRondeId = localStorage.getItem('typeRondeId');
                console.log(`[PHOTO POINT] ID trouvé dans localStorage: ${typeRondeId}`);
            }
            
            if (!typeRondeId) {
                console.error('[PHOTO POINT] Aucun ID de type de ronde trouvé');
                return null;
            }
            
            // Récupérer le numéro d'étape actuel
            let etapeNumero = window.currentEtapeNumero;
            if (!etapeNumero) {
                // Essayer de récupérer depuis l'URL ou d'autres sources
                const urlParams = new URLSearchParams(window.location.search);
                etapeNumero = urlParams.get('etape') || localStorage.getItem('currentEtape');
                console.log(`[PHOTO POINT] Etape récupérée: ${etapeNumero}`);
            }
            
            // Extraire le numéro de question et de vérification depuis le contexte
            let questionNumero = null;
            let verificationNumero = null;
            
            // Essayer de récupérer depuis l'élément cliqué ou le contexte
            try {
                // Essayer d'extraire le numéro de question depuis le contexte de l'événement
                let currentElement = event?.target || document.activeElement;
                let questionFound = false;
                
                // Chercher dans la hiérarchie des éléments parents
                while (currentElement && !questionFound) {
                    // Chercher un élément avec data-question-numero
                    if (currentElement.hasAttribute && currentElement.hasAttribute('data-question-numero')) {
                        questionNumero = currentElement.getAttribute('data-question-numero');
                        verificationNumero = currentElement.getAttribute('data-verification-numero');
                        questionFound = true;
                        break;
                    }
                    
                    // Chercher dans les éléments enfants
                    const childWithQuestion = currentElement.querySelector('[data-question-numero]');
                    if (childWithQuestion) {
                        questionNumero = childWithQuestion.getAttribute('data-question-numero');
                        verificationNumero = childWithQuestion.getAttribute('data-verification-numero');
                        questionFound = true;
                        break;
                    }
                    
                    // Chercher un ID qui contient le pattern radio-qX
                    if (currentElement.id && currentElement.id.match(/radio-q(\d+)/)) {
                        const match = currentElement.id.match(/radio-q(\d+)/);
                        if (match) {
                            questionNumero = match[1];
                            questionFound = true;
                            break;
                        }
                    }
                    
                    currentElement = currentElement.parentElement;
                }
                
                // Fallback: essayer de récupérer depuis le localStorage ou le contexte global
                if (!questionNumero) {
                    questionNumero = localStorage.getItem('currentQuestionNumero');
                    verificationNumero = localStorage.getItem('currentVerificationNumero');
                }
                
                // Si toujours pas trouvé, essayer de récupérer depuis l'URL ou le contexte de la page
                if (!verificationNumero) {
                    // Essayer de récupérer depuis l'URL
                    const urlParams = new URLSearchParams(window.location.search);
                    verificationNumero = urlParams.get('verification') || urlParams.get('v');
                    
                    // Fallback: utiliser 1 par défaut pour la première vérification
                    if (!verificationNumero || verificationNumero === '0') {
                        verificationNumero = '1';
                        console.log('[PHOTO POINT] Vérification par défaut utilisée: 1');
                    }
                }
                
                // Si toujours pas de question trouvée, essayer de détecter depuis les éléments de la page
                if (!questionNumero) {
                    // Chercher tous les éléments radio actifs pour détecter la question courante
                    const activeRadios = document.querySelectorAll('input[type="radio"]:checked');
                    for (const radio of activeRadios) {
                        if (radio.id && radio.id.match(/radio-q(\d+)/)) {
                            const match = radio.id.match(/radio-q(\d+)/);
                            if (match) {
                                questionNumero = match[1];
                                console.log(`[PHOTO POINT] Question détectée depuis radio actif: ${questionNumero}`);
                                break;
                            }
                        }
                    }
                }
                
                console.log(`[PHOTO POINT] Question: ${questionNumero}, Vérification: ${verificationNumero}, Étape: ${etapeNumero}`);
            } catch (e) {
                console.warn('[PHOTO POINT] Erreur récupération contexte question:', e);
            }
            
            // Construire la requête MinIO avec les paramètres spécifiques
            const response = await ipcRenderer.invoke('get-ronde-image', {
                typeRondeId: typeRondeId,
                etapeNumero: etapeNumero,
                imageType: 'point_controle',
                questionNumero: questionNumero,
                verificationNumero: verificationNumero
            });
            
            if (response && response.success && response.base64) {
                const dataUrl = `data:${response.mimeType};base64,${response.base64}`;
                _photoPointCache.set(cleanPath, dataUrl);
                console.log('[PHOTO POINT] Image chargée depuis MinIO avec succès');
                return dataUrl;
            } else if (response && !response.success) {
                console.warn('[PHOTO POINT] Erreur MinIO:', response.error);
            }
        }
        // Fallback : essayer FileSystem directement si autorisé
        if (window.require) {
            const fs = window.require('fs');
            const path = window.require('path');
            if (fs.existsSync(cleanPath)) {
                const ext = path.extname(cleanPath).toLowerCase().replace('.', '') || 'jpg';
                const mime = ext === 'png' ? 'image/png' : (ext === 'gif' ? 'image/gif' : 'image/jpeg');
                const buffer = fs.readFileSync(cleanPath);
                const base64 = buffer.toString('base64');
                const dataUrl = `data:${mime};base64,${base64}`;
                _photoPointCache.set(cleanPath, dataUrl);
                return dataUrl;
            }
        }
    } catch (e) {
        console.error('[PHOTO POINT] Erreur lecture fichier:', e);
    }
    return null;
}

// Fonction utilitaire pour déterminer la classe CSS selon le nombre de chiffres
function getDigitClass(numero) {
    const numStr = String(numero);
    const digitCount = numStr.length;
    
    if (digitCount >= 3) {
        return 'triple-digit';
    } else if (digitCount === 2) {
        return 'multi-digit';
    }
    return ''; // 1 chiffre = classe par défaut
}

// Fonction pour skipper une vérification avec obligation de saisir une observation
function skipVerification() {
    if (!verificationActuelle) return;

    // Récupérer les observations, car c'est obligatoire pour skipper
    const observationText = document.getElementById('observationText');
    if (observationText) {
        verificationActuelle.observations = observationText.value;
    } else {
        // Fallback si l'élément n'existe pas pour une raison quelconque
        verificationActuelle.observations = verificationActuelle.observations || "Vérification sautée sans observations.";
    }
    
    verificationActuelle.status = 'Skip';
    
    // Appeler la nouvelle fonction de sauvegarde centralisée
    sauvegarderVerification();
    
    console.log(`[ACTION] Vérification ${etapeNumero}-${verifNumero} marquée comme sautée.`);
}

// Fonction pour mettre à jour le compteur de questions répondues
function updateQuestionCounter() {
    const verificationTitle = document.getElementById('verificationTitle');
    if (!verificationTitle) return;
    
    // Compter uniquement les questions visibles (non masquées par conditions)
    const totalQuestions = Array.from(document.querySelectorAll('.equipment-item[data-question-numero]'))
        .filter(el => !el.classList.contains('hidden-question') && el.offsetParent !== null)
        .length;
    
    // Compter les questions répondues
    let questionsRepondues = 0;
    document.querySelectorAll('.equipment-item[data-question-numero]').forEach(item => {
        if (item.classList.contains('hidden-question') || item.offsetParent === null) return; // ignorer masquées
        let hasAnswer = false;
        
        // Vérifier les radios
        const radios = item.querySelectorAll('input[type="radio"]');
        if (radios.length > 0) {
            hasAnswer = Array.from(radios).some(radio => radio.checked);
        }
        
        // Vérifier les inputs numériques
        if (!hasAnswer) {
            const numberInputs = item.querySelectorAll('input[type="number"]');
            hasAnswer = Array.from(numberInputs).some(input => input.value.trim() !== '');
        }
        
        // Vérifier les textareas
        if (!hasAnswer) {
            const textareas = item.querySelectorAll('textarea');
            hasAnswer = Array.from(textareas).some(textarea => textarea.value.trim() !== '');
        }
        
        if (hasAnswer) {
            questionsRepondues++;
        }
    });
    
    // Mettre à jour le titre avec le compteur
    const baseTitle = `Vérification ${verifNumero + 1}`;
    verificationTitle.textContent = `${baseTitle} (${questionsRepondues}/${totalQuestions} questions)`;
}

// ===== MOTEUR CONDITIONNEL MULTI-NIVEAUX =====
function evaluateConditionalQuestions() {
    try {
        const items = Array.from(document.querySelectorAll('.equipment-item[data-question-numero]'));
        if (items.length === 0) return;

        // Index valeurs radios (réponses existantes)
        const answerIndex = {};
        if (verificationActuelle && verificationActuelle.dynamicAnswers) {
            Object.entries(verificationActuelle.dynamicAnswers).forEach(([key, val]) => {
                if (key.startsWith('choix-') && val && typeof val === 'object') {
                    answerIndex[key.substring(6)] = val.valeur;
                }
            });
        }

        // Index conditionKey -> valeur (direct DOM scan) pour les questions mères
        const conditionAnswerIndex = {};
        items.forEach(item => {
            const condKey = item.getAttribute('data-condition-key');
            if (condKey) {
                const checked = item.querySelector('input[type="radio"]:checked');
                if (checked) conditionAnswerIndex[condKey] = checked.value;
            }
        });

    // Mapping condition_cle -> numero de question parent depuis la structure de vérifications
    let mappingConditions = (verificationsParEtape?.[etapeNumero]?.[verifNumero + 1]?.__conditions) || {};
        // Fallback dynamique : reconstruire la map depuis le DOM si elle est vide (ex: anciennes données du store sans nouvelle colonne)
        if (Object.keys(mappingConditions).length === 0) {
            const domMap = {};
            items.forEach(it => {
                const ck = it.getAttribute('data-condition-key');
                const qn = it.getAttribute('data-question-numero');
                if (ck && qn) domMap[ck] = qn;
            });
            if (Object.keys(domMap).length > 0) {
                mappingConditions = domMap;
                console.log('[COND][BUILD] Mapping reconstruit depuis DOM:', mappingConditions);
            }
        }

        // Injection CSS si absent (sécurise le masquage)
        if (!document.getElementById('conditional-style')) {
            const styleTag = document.createElement('style');
            styleTag.id = 'conditional-style';
            // Masquer uniquement par display:none pour éviter de figer pointer-events
            styleTag.textContent = '.hidden-question{display:none !important;}';
            document.head.appendChild(styleTag);
        }

        console.log('[COND][START] Evaluation conditionnelle');
        console.log('[COND][INDEX] Réponses par numero:', answerIndex);
        console.log('[COND][INDEX] Réponses par conditionKey:', conditionAnswerIndex);
    console.log('[COND][INDEX] Mapping condition->numero:', mappingConditions);

        // Deux passes pour stabiliser l'état (imbriqués)
        for (let pass = 0; pass < 2; pass++) {
            console.log(`[COND][PASS] Pass ${pass+1}`);
            items.forEach(item => {
                const showIfKey = item.getAttribute('data-show-if-key');
                const rawValues = item.getAttribute('data-show-if-values');
                if (!showIfKey || !rawValues) return; // non conditionnel
                const values = rawValues.split('|').map(v => v.trim()).filter(Boolean);
                if (values.length === 0) return;

                // Parent identifié par data-condition-key
                const parent = items.find(i => i.getAttribute('data-condition-key') === showIfKey);
                let parentValue = null;
                if (parent) {
                    const checked = parent.querySelector('input[type="radio"]:checked');
                    if (checked) parentValue = checked.value;
                }
                // Fallback: mapping condition key direct
                if (!parentValue && conditionAnswerIndex[showIfKey]) parentValue = conditionAnswerIndex[showIfKey];
                // Fallback supplémentaire: si showIfKey ressemble à un numéro
                if (!parentValue && answerIndex[showIfKey]) parentValue = answerIndex[showIfKey];
                // Nouveau fallback via mapping __conditions
                if (!parentValue) {
                    const parentNumero = mappingConditions[showIfKey];
                    if (parentNumero && answerIndex[parentNumero] !== undefined) {
                        parentValue = answerIndex[parentNumero];
                    }
                }

                const visible = parentValue && values.includes(parentValue);
                console.log('[COND][ITEM]', {
                    question: item.getAttribute('data-question-numero'),
                    showIfKey,
                    values,
                    parentValue,
                    visible
                });
                if (visible) {
                    item.classList.remove('hidden-question');
                    item.style.display = '';
                } else {
                    if (!item.classList.contains('hidden-question')) {
                        clearAnswerForItem(item);
                    }
                    item.classList.add('hidden-question');
                    // Laisser le CSS gérer (display:none !important); mais on force quand même
                    item.style.display = 'none';
                }
            });
        }
        console.log('[COND][END] Evaluation terminée');
    } catch (e) {
        console.warn('[CONDITIONS] Erreur evaluateConditionalQuestions:', e);
    }
}

function clearAnswerForItem(item) {
    if (!verificationActuelle) return;
    const qNum = item.getAttribute('data-question-numero');
    if (!qNum) return;
    if (verificationActuelle.dynamicAnswers) {
        Object.keys(verificationActuelle.dynamicAnswers)
            .filter(k => k === `choix-${qNum}` || k === `mesure-${qNum}` || k === `commentaire-${qNum}`)
            .forEach(k => delete verificationActuelle.dynamicAnswers[k]);
    }
    item.querySelectorAll('input[type="radio"]').forEach(r => r.checked = false);
    item.querySelectorAll('input[type="number"]').forEach(i => i.value = '');
    item.querySelectorAll('textarea').forEach(t => t.value = '');
    item.classList.remove('question-answered');
}

// Signature opérateur : canvas + événements (moderne, tactile)
function initOperatorSignaturePad() {
    const canvas = document.getElementById('operatorSignatureCanvas');
    const clearBtn = document.getElementById('signatureClearBtn');
    const confirmBtn = document.getElementById('signatureConfirmBtn');
    if (!canvas || !verificationActuelle) return;

    const ctx = canvas.getContext('2d');
    let drawing = false;
    let lastX = 0, lastY = 0;

    function getPos(e) {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        return { x: (clientX - rect.left) * scaleX, y: (clientY - rect.top) * scaleY };
    }

    function start(e) { e.preventDefault(); drawing = true; const p = getPos(e); lastX = p.x; lastY = p.y; }
    function move(e) {
        e.preventDefault();
        if (!drawing) return;
        const p = getPos(e);
        ctx.strokeStyle = '#1a1a1a';
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(lastX, lastY);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        lastX = p.x; lastY = p.y;
    }
    function end(e) { e.preventDefault(); drawing = false; }

    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    canvas.addEventListener('pointerdown', start);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointerleave', end);
    canvas.addEventListener('touchstart', start, { passive: false });
    canvas.addEventListener('touchmove', move, { passive: false });
    canvas.addEventListener('touchend', end, { passive: false });

    if (clearBtn) clearBtn.addEventListener('click', () => {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    });

    if (confirmBtn) confirmBtn.addEventListener('click', () => {
        const dataUrl = canvas.toDataURL('image/png');
        if (!dataUrl || dataUrl.length < 100) {
            if (typeof showStatusMessage === 'function') showStatusMessage('Veuillez signer dans la zone ci-dessus.', 'warning');
            return;
        }
        let operatorName = '';
        try {
            const u = JSON.parse(localStorage.getItem('user') || '{}');
            operatorName = (u.prenom && u.nom) ? (u.prenom + ' ' + u.nom) : (u.email || '');
        } catch (e) {}
        verificationActuelle.operatorSignature = { dataUrl, date: new Date().toISOString(), operatorName };
        const block = document.querySelector('.signature-operator-block');
        if (block) {
            block.innerHTML = `
                <h4 class="signature-operator-title"><i class="fas fa-signature"></i> Signature de l'opérateur</h4>
                <div class="signature-signed-state">
                    <img src="${dataUrl}" alt="Signature" class="signature-thumbnail">
                    <p class="signature-meta">Signé le ${new Date().toLocaleString('fr-FR')}${operatorName ? ' par ' + operatorName : ''}</p>
                </div>
            `;
        }
        if (typeof showStatusMessage === 'function') showStatusMessage('Signature enregistrée.', 'success');
    });
}

// Fonction pour initialiser l'état des questions déjà répondues
function initializeQuestionStates() {
    document.querySelectorAll('.equipment-item[data-question-numero]').forEach(item => {
        let hasAnswer = false;
        
        // Vérifier les radios
        const radios = item.querySelectorAll('input[type="radio"]');
        if (radios.length > 0) {
            hasAnswer = Array.from(radios).some(radio => radio.checked);
        }
        
        // Vérifier les inputs numériques
        if (!hasAnswer) {
            const numberInputs = item.querySelectorAll('input[type="number"]');
            hasAnswer = Array.from(numberInputs).some(input => input.value.trim() !== '');
        }
        
        // Vérifier les textareas
        if (!hasAnswer) {
            const textareas = item.querySelectorAll('textarea');
            hasAnswer = Array.from(textareas).some(textarea => textarea.value.trim() !== '');
        }
        
        // Appliquer le style si la question est répondue
        if (hasAnswer) {
            item.classList.add('question-answered');
        } else {
            item.classList.remove('question-answered');
        }
    });
}

// Fonction pour initialiser les événements des éléments dynamiques
function initializeDynamicFormEvents() {
    const verificationBody = document.querySelector('.verification-body');
    if (!verificationBody) return;

    // CORRECTION : Utiliser 'change' pour les radios et 'input' pour les autres
    verificationBody.addEventListener('change', (e) => {
        const target = e.target;
        
        // Traiter spécifiquement les radios
        if (target.type === 'radio' && target.hasAttribute('data-question')) {
            console.log(`🔧 [EVENT HANDLER] Radio changé: ${target.getAttribute('data-question')} = ${target.value}`);
            
            const questionElement = target.closest('.equipment-item');
            if (!questionElement) return;

            const questionNumero = questionElement.dataset.questionNumero;
            if (!questionNumero) {
                console.warn('Impossible de trouver le numéro de la question pour', target);
                return;
            }

            if (!verificationActuelle.dynamicAnswers) {
                verificationActuelle.dynamicAnswers = {};
            }

            // Utiliser le data-question comme clé (ex: "choix-1")
            const questionKey = target.getAttribute('data-question');
            
            let answer = {
                valeur: target.value,
                type: 'choix'
            };

            // Enrichir avec le titre de la question
            const etapeVerifs = verificationsParEtape[etapeNumero];
            const actualVerifNumero = verifNumero + 1;
            const currentVerif = etapeVerifs && etapeVerifs[actualVerifNumero];
            
            if (currentVerif && currentVerif.questionsList) {
                const questionData = currentVerif.questionsList.find(q => 
                    q.numero == questionNumero || q.question_numero == questionNumero
                );
                if (questionData && questionData.titre) {
                    answer.titre = questionData.titre;
                }
            }

            verificationActuelle.dynamicAnswers[questionKey] = answer;
            console.log(`🔧 [EVENT HANDLER] Réponse sauvegardée: ${questionKey} =`, answer);
            
            // Mettre à jour l'apparence visuelle
            updateQuestionAppearance(questionElement);
            updateQuestionCounter();
            if (typeof evaluateConditionalQuestions === 'function') {
                evaluateConditionalQuestions();
            }
            
            return; // Important : sortir ici pour éviter le double traitement
        }
    });

    // Écouteur séparé pour les inputs numériques et textarea
    verificationBody.addEventListener('input', (e) => {
        const target = e.target;
        
        // Ignorer les radios (déjà traités par l'écouteur 'change')
        if (target.type === 'radio') return;
        
        // S'assurer qu'on interagit avec un champ de formulaire dynamique
        if (!target.matches('.dynamic-input')) return;

        const questionElement = target.closest('.equipment-item');
        if (!questionElement) return;

        const questionNumero = questionElement.dataset.questionNumero;
        if (!questionNumero) {
            console.warn('Impossible de trouver le numéro de la question pour', target);
            return;
        }

        if (!verificationActuelle.dynamicAnswers) {
            verificationActuelle.dynamicAnswers = {};
        }

        // Utiliser le data-question comme clé
        const questionKey = target.getAttribute('data-question');
        
        let answer = {
            valeur: target.value,
            type: ''
        };

        if (target.matches('.level-input')) {
            answer.type = 'mesure';
        } else if (target.matches('.comment-input')) {
            answer.type = 'commentaire';
        }

        // Enrichir avec le titre de la question
        const etapeVerifs = verificationsParEtape[etapeNumero];
        const actualVerifNumero = verifNumero + 1;
        const currentVerif = etapeVerifs && etapeVerifs[actualVerifNumero];
        
        if (currentVerif && currentVerif.questionsList) {
            const questionData = currentVerif.questionsList.find(q => 
                q.numero == questionNumero || q.question_numero == questionNumero
            );
            if (questionData && questionData.titre) {
                answer.titre = questionData.titre;
                console.log(`[DYNAMIC EVENT] Titre ajouté pour question ${questionNumero}: "${questionData.titre}"`);
            }
        }

        verificationActuelle.dynamicAnswers[questionKey] = answer;
        console.log(`🔧 [EVENT HANDLER] Réponse sauvegardée pour input: ${questionKey} =`, answer);
        
        // Mettre à jour l'apparence visuelle
        updateQuestionAppearance(questionElement);
        updateQuestionCounter();
        if (typeof evaluateConditionalQuestions === 'function') {
            evaluateConditionalQuestions();
        }
    });

    // Écouteur spécifique pour le textarea d'observations générales
    const observationText = document.getElementById('observationText');
    if (observationText) {
        // Supprimer les anciens écouteurs pour éviter les doublons
        const newObservationText = observationText.cloneNode(true);
        observationText.parentNode.replaceChild(newObservationText, observationText);
        
        // S'assurer que le textarea est toujours interactif
        newObservationText.removeAttribute('disabled');
        newObservationText.readOnly = false;
        newObservationText.style.pointerEvents = 'auto';
        newObservationText.style.userSelect = 'text';
        newObservationText.tabIndex = 0;
        
        // Ajouter l'écouteur d'événement pour sauvegarder les observations
        newObservationText.addEventListener('input', (e) => {
            if (verificationActuelle) {
                verificationActuelle.observations = e.target.value;
                console.log('[OBS] Observations mises à jour:', e.target.value);
            }
        });
        
        // Observer toute tentative de désactivation
        const obsObserver = new MutationObserver(() => {
            if (newObservationText.disabled || newObservationText.readOnly || 
                getComputedStyle(newObservationText).pointerEvents === 'none') {
                console.warn('[OBS] Réactivation automatique de la zone observations');
                newObservationText.disabled = false;
                newObservationText.readOnly = false;
                newObservationText.style.pointerEvents = 'auto';
                newObservationText.style.userSelect = 'text';
            }
        });
        obsObserver.observe(newObservationText, { 
            attributes: true, 
            attributeFilter: ['disabled', 'readonly', 'style', 'class'] 
        });
        
        // Focus immédiat au premier clic
        newObservationText.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            if (newObservationText !== document.activeElement) {
                newObservationText.focus();
                newObservationText.select();
            }
        }, { capture: true, once: true });
        
        // Restaurer la valeur si elle existe
        if (verificationActuelle && verificationActuelle.observations) {
            newObservationText.value = verificationActuelle.observations;
        }
        
        console.log('[OBS] Textarea observations initialisé et sécurisé');
    }
}

// Fonction pour initialiser les événements des observations par question
function initQuestionObservationEvents() {
    console.log('[OBS QUESTION] Initialisation des événements d\'observation par question...');
    
    // S'assurer que tous les champs d'observation sont éditables (jamais désactivés)
    document.querySelectorAll('.question-observation-input').forEach(textarea => {
        textarea.removeAttribute('disabled');
        textarea.removeAttribute('readonly');
        textarea.disabled = false;
        textarea.readOnly = false;
    });
    
    // Gestion du toggle des champs d'observation
    document.querySelectorAll('.obs-toggle-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            
            const questionNumero = btn.getAttribute('data-obs-toggle');
            const fieldContainer = document.getElementById(`obs-field-${questionNumero}`);
            
            if (fieldContainer) {
                const isHidden = fieldContainer.style.display === 'none';
                fieldContainer.style.display = isHidden ? 'block' : 'none';
                
                const textarea = fieldContainer.querySelector('.question-observation-input');
                if (textarea) {
                    textarea.removeAttribute('disabled');
                    textarea.removeAttribute('readonly');
                    textarea.disabled = false;
                    textarea.readOnly = false;
                }
                if (isHidden && textarea) {
                    textarea.focus();
                }
                
                console.log(`[OBS QUESTION] Toggle observation question ${questionNumero}: ${isHidden ? 'ouvert' : 'fermé'}`);
            }
        });
    });
    
    // Gestion de la saisie des observations
    document.querySelectorAll('.question-observation-input').forEach(textarea => {
        textarea.addEventListener('input', (e) => {
            const questionNumero = textarea.getAttribute('data-obs-for');
            const value = textarea.value.trim();
            
            // Sauvegarder l'observation dans verificationActuelle
            if (!verificationActuelle.questionObservations) {
                verificationActuelle.questionObservations = {};
            }
            
            verificationActuelle.questionObservations[questionNumero] = value;
            
            // Mettre à jour l'apparence du bouton toggle
            const toggleBtn = document.querySelector(`[data-obs-toggle="${questionNumero}"]`);
            if (toggleBtn) {
                if (value) {
                    toggleBtn.classList.add('has-observation');
                    toggleBtn.title = 'Observation ajoutée';
                } else {
                    toggleBtn.classList.remove('has-observation');
                    toggleBtn.title = 'Ajouter une observation';
                }
            }
            
            console.log(`[OBS QUESTION] Observation question ${questionNumero}: "${value.substring(0, 50)}..."`);
        });
    });
    
    // Restaurer les observations existantes
    if (verificationActuelle && verificationActuelle.questionObservations) {
        Object.entries(verificationActuelle.questionObservations).forEach(([questionNumero, observation]) => {
            const textarea = document.querySelector(`[data-obs-for="${questionNumero}"]`);
            const toggleBtn = document.querySelector(`[data-obs-toggle="${questionNumero}"]`);
            const fieldContainer = document.getElementById(`obs-field-${questionNumero}`);
            
            if (textarea && observation) {
                textarea.value = observation;
                textarea.removeAttribute('disabled');
                textarea.removeAttribute('readonly');
                textarea.disabled = false;
                textarea.readOnly = false;
                
                if (toggleBtn) {
                    toggleBtn.classList.add('has-observation');
                    toggleBtn.title = 'Observation ajoutée';
                }
                
                if (fieldContainer) {
                    fieldContainer.style.display = 'block';
                }
            }
        });
        console.log('[OBS QUESTION] Observations existantes restaurées:', verificationActuelle.questionObservations);
    }
    
    console.log('[OBS QUESTION] Événements initialisés');
}

// Fonction pour initialiser le lightbox des photos de point de contrôle
async function initPhotoThumbnailLightbox() {
    console.log('[LIGHTBOX] Initialisation du lightbox pour les miniatures...');
    
    // Créer le modal lightbox s'il n'existe pas
    let lightboxOverlay = document.querySelector('.photo-lightbox-overlay');
    if (!lightboxOverlay) {
        lightboxOverlay = document.createElement('div');
        lightboxOverlay.className = 'photo-lightbox-overlay';
        lightboxOverlay.innerHTML = `
            <div class="photo-lightbox-content">
                <button class="photo-lightbox-close" title="Fermer">
                    <i class="fas fa-times"></i>
                </button>
                <img src="" alt="Photo du point de contrôle">
                <div class="photo-lightbox-caption">Photo du point de contrôle</div>
            </div>
        `;
        document.body.appendChild(lightboxOverlay);
        
        // Fermer au clic sur l'overlay
        lightboxOverlay.addEventListener('click', (e) => {
            if (e.target === lightboxOverlay) {
                closeLightbox();
            }
        });
        
        // Fermer au clic sur le bouton
        lightboxOverlay.querySelector('.photo-lightbox-close').addEventListener('click', closeLightbox);
        
        // Fermer avec Escape
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && lightboxOverlay.classList.contains('active')) {
                closeLightbox();
            }
        });
    }
    
    function closeLightbox() {
        lightboxOverlay.classList.remove('active');
    }
    
    function openLightbox(imageSrc) {
        const img = lightboxOverlay.querySelector('img');
        img.src = imageSrc;
        lightboxOverlay.classList.add('active');
    }
    
    // Charger les miniatures et attacher les événements
    const containers = document.querySelectorAll('.photo-thumbnail-container');
    console.log(`[LIGHTBOX] ${containers.length} miniatures trouvées`);
    
    for (const container of containers) {
        const photoPath = container.getAttribute('data-photo-path');
        const img = container.querySelector('.photo-thumbnail');
        const placeholder = container.querySelector('.photo-thumbnail-placeholder');
        
        // Réinitialiser l'image et vérifier si le chemin a changé
        const cachedPath = container.getAttribute('data-cached-path');
        const needsReload = !cachedPath || cachedPath !== photoPath;
        
        if (needsReload) {
            // Le chemin a changé ou première charge, réinitialiser
            if (img) {
                img.src = '';
                img.style.display = 'none';
            }
            if (placeholder) {
                placeholder.innerHTML = '<i class="fas fa-image"></i><span class="loading-text">...</span>';
                placeholder.style.display = 'block';
                placeholder.style.color = '';
            }
            container.removeAttribute('data-loaded-src');
            container.removeAttribute('data-cached-path');
        }
        
        if (photoPath && img) {
            try {
                let dataUrl = null;
                
                if (!needsReload && container.getAttribute('data-loaded-src')) {
                    // Le chemin n'a pas changé, réutiliser le dataUrl existant
                    dataUrl = container.getAttribute('data-loaded-src');
                    console.log(`[LIGHTBOX] Réutilisation image en cache pour question ${container.getAttribute('data-question-numero')}`);
                } else {
                    // Le chemin a changé ou première charge, charger la nouvelle image
                    console.log(`[LIGHTBOX] Chargement nouvelle image pour question ${container.getAttribute('data-question-numero')}: ${photoPath}`);
                    dataUrl = await chargerPhotoPoint(photoPath);
                }
                
                if (dataUrl) {
                    img.src = dataUrl;
                    img.style.display = 'block';
                    if (placeholder) placeholder.style.display = 'none';
                    
                    // Stocker le dataUrl et le chemin pour le lightbox et la vérification future
                    container.setAttribute('data-loaded-src', dataUrl);
                    container.setAttribute('data-cached-path', photoPath);
                    console.log(`[LIGHTBOX] Miniature chargée pour question ${container.getAttribute('data-question-numero')}`);
                } else {
                    // Erreur de chargement - afficher icône erreur
                    if (placeholder) {
                        placeholder.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';
                        placeholder.style.color = '#f59e0b';
                    }
                }
            } catch (err) {
                console.warn('[LIGHTBOX] Erreur chargement miniature:', err);
                if (placeholder) {
                    placeholder.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';
                    placeholder.style.color = '#f59e0b';
                }
            }
        }
        
        // Attacher l'événement de clic pour ouvrir le lightbox (une seule fois)
        if (!container.hasAttribute('data-lightbox-attached')) {
            container.setAttribute('data-lightbox-attached', 'true');
            container.addEventListener('click', (e) => {
                e.stopPropagation();
                const loadedSrc = container.getAttribute('data-loaded-src');
                if (loadedSrc) {
                    openLightbox(loadedSrc);
                    console.log('[LIGHTBOX] Ouverture image');
                }
            });
        }
    }
    
    console.log('[LIGHTBOX] Lightbox initialisé');
}

// [DEPRECATED] Ancienne fonction maintenue temporairement pour compat; déléguée au moteur autonome
function appliquerAffichageConditionnel() {
    return;
}

// Évaluateur minimal: affiche/masque les enfants selon la valeur de la mère
// (suppression de evaluateConditionalSimple)

// Fonction helper pour mettre à jour l'apparence d'une question
function updateQuestionAppearance(questionElement) {
    if (!questionElement) return;
    
    let hasAnswer = false;
    
    // Vérifier les radios
    const radios = questionElement.querySelectorAll('input[type="radio"]');
    if (radios.length > 0) {
        hasAnswer = Array.from(radios).some(radio => radio.checked);
    }
    
    // Vérifier les inputs numériques
    if (!hasAnswer) {
        const numberInputs = questionElement.querySelectorAll('input[type="number"]');
        hasAnswer = Array.from(numberInputs).some(input => input.value.trim() !== '');
    }
    
    // Vérifier les textareas
    if (!hasAnswer) {
        const textareas = questionElement.querySelectorAll('textarea');
        hasAnswer = Array.from(textareas).some(textarea => textarea.value.trim() !== '');
    }
    
    // Appliquer le style approprié
    if (hasAnswer) {
        questionElement.classList.add('question-answered');
        questionElement.classList.remove('question-unanswered');
    } else {
        questionElement.classList.remove('question-answered');
        questionElement.classList.add('question-unanswered');
    }
}

function restaurerReponsesDynamiques() {
    console.log(`%c🔄 [RESTAURATION] ========================================`, 'color: green; font-weight: bold;');
    console.log('🔄 [RESTAURATION] verificationActuelle:', verificationActuelle);
    
    if (!verificationActuelle || !verificationActuelle.dynamicAnswers) {
        console.warn('%c⚠️ [RESTAURATION] AUCUNE RÉPONSE À RESTAURER !', 'color: orange; font-weight: bold;');
        console.warn('⚠️ [RESTAURATION] verificationActuelle existe:', !!verificationActuelle);
        console.warn('⚠️ [RESTAURATION] dynamicAnswers existe:', !!verificationActuelle?.dynamicAnswers);
        return;
    }
    
    console.log('%c🔄 [RESTAURATION] Début restauration des réponses dynamiques', 'color: green; font-weight: bold;');
    console.log('🔄 [RESTAURATION] Nombre de réponses à restaurer:', Object.keys(verificationActuelle.dynamicAnswers).length);
    console.log('🔄 [RESTAURATION] Détail des réponses:', verificationActuelle.dynamicAnswers);
    
    // Si le DOM n'est pas encore prêt, réessayer après un délai
    const verificationBody = document.querySelector('.verification-body');
    if (!verificationBody) {
        console.warn('⚠️ [RESTAURATION] DOM pas encore prêt, nouvelle tentative dans 300ms');
        setTimeout(() => restaurerReponsesDynamiques(), 300);
        return;
    }
    
    console.log('✅ [RESTAURATION] DOM prêt, début de la restauration des champs...');
    
    let restoredCount = 0;
    let failedCount = 0;
    
    Object.entries(verificationActuelle.dynamicAnswers).forEach(([questionId, answer]) => {
        console.log(`🔄 [RESTAURATION] Traitement ${questionId}:`, answer);
        
        // Restaurer les inputs numériques
        if (answer.type === 'mesure') {
            const input = document.querySelector(`.dynamic-input[data-question="${questionId}"]`);
            if (input) {
                input.value = answer.valeur || '';
                console.log(`✅ [RESTAURATION] Mesure restaurée: ${questionId} = ${answer.valeur}`);
                restoredCount++;
                
                // Restaurer également l'unité si un sélecteur d'unité existe
                if (answer.unite) {
                    const questionNumero = questionId.split('-')[1];
                    const unitSelect = document.querySelector(`select.unit-select[data-question-numero="${questionNumero}"]`);
                    if (unitSelect) {
                        unitSelect.value = answer.unite;
                        console.log(`✅ [RESTAURATION] Unité restaurée: ${questionId} = ${answer.unite}`);
                    }
                }
            } else {
                console.warn(`⚠️ [RESTAURATION] Input mesure non trouvé pour: ${questionId}`);
                failedCount++;
            }
        }
        // Restaurer les radios
        else if (answer.type === 'statut' || answer.type === 'choix' || answer.type === 'radio') {
            // ✅ CORRECTION : Utiliser data-question ET value pour trouver le bon bouton radio
            console.log(`🔍 [RESTAURATION] Recherche radio: questionId="${questionId}", valeur="${answer.valeur}"`);
            
            const input = document.querySelector(`input[data-question="${questionId}"][value="${answer.valeur}"]`);
            if (input) {
                input.checked = true;
                console.log(`✅ [RESTAURATION] Radio restauré: ${questionId} = ${answer.valeur}`);
                restoredCount++;
                
                // Vérification supplémentaire
                const allRadiosWithSameName = document.querySelectorAll(`input[name="${input.name}"]`);
                console.log(`🔍 [RESTAURATION] Groupe radio "${input.name}" contient ${allRadiosWithSameName.length} options`);
                
                // Vérifier qu'un seul radio est coché dans ce groupe
                const checkedInGroup = Array.from(allRadiosWithSameName).filter(r => r.checked);
                console.log(`🔍 [RESTAURATION] ${checkedInGroup.length} radio(s) coché(s) dans le groupe "${input.name}"`);
                
                // ✅ CORRECTION : S'assurer qu'aucun autre radio du même groupe n'est coché
                allRadiosWithSameName.forEach(r => {
                    if (r !== input && r.checked) {
                        r.checked = false;
                        console.log(`🔧 [RESTAURATION] Radio "${r.value}" décoché pour éviter les conflits`);
                    }
                });
                
            } else {
                console.warn(`⚠️ [RESTAURATION] Input radio non trouvé pour: ${questionId} avec valeur "${answer.valeur}"`);
                failedCount++;
                
                // Debug : lister tous les inputs radio disponibles pour cette question
                const allInputsForQuestion = document.querySelectorAll(`input[data-question="${questionId}"]`);
                console.log(`🔍 [RESTAURATION] Inputs disponibles pour ${questionId}:`, 
                    Array.from(allInputsForQuestion).map(i => ({ value: i.value, name: i.name, id: i.id })));
            }
        }
        // Restaurer les textareas
        else if (answer.type === 'commentaire') {
            const input = document.querySelector(`textarea.dynamic-input[data-question="${questionId}"]`);
            if (input) {
                input.value = answer.valeur || '';
                console.log(`✅ [RESTAURATION] Commentaire restauré: ${questionId} = ${answer.valeur}`);
                restoredCount++;
            } else {
                console.warn(`⚠️ [RESTAURATION] Textarea non trouvé pour: ${questionId}`);
                failedCount++;
            }
        }
    });
    
    console.log(`%c✅ [RESTAURATION] Restauration terminée: ${restoredCount} restaurées, ${failedCount} échouées`, 'color: green; font-weight: bold; font-size: 14px;');
    
    // Notification visuelle pour l'utilisateur
    if (restoredCount > 0) {
        showStatusMessage(`✅ ${restoredCount} réponse(s) restaurée(s)`, 'success', 2000);
    }
    
    // Si certaines réponses n'ont pas pu être restaurées, réessayer après un délai
    if (failedCount > 0) {
        console.log(`🔄 [RESTAURATION] Nouvelle tentative pour ${failedCount} réponse(s) non restaurée(s)...`);
        setTimeout(() => {
            // Réessayer seulement pour les échecs
            Object.entries(verificationActuelle.dynamicAnswers).forEach(([questionId, answer]) => {
                let input = null;
                if (answer.type === 'mesure') {
                    input = document.querySelector(`.dynamic-input[data-question="${questionId}"]`);
                } else if (answer.type === 'choix' || answer.type === 'statut') {
                    input = document.querySelector(`input[data-question="${questionId}"][value="${answer.valeur}"]`);
                } else if (answer.type === 'commentaire') {
                    input = document.querySelector(`textarea.dynamic-input[data-question="${questionId}"]`);
                }
                
                if (input) {
                    if (input.type === 'radio') {
                        input.checked = true;
                    } else {
                        input.value = answer.valeur || '';
                    }
                    console.log(`✅ [RESTAURATION RETRY] ${questionId} restaurée`);
                }
            });
        }, 200);
    }
    
    // Initialiser les états visuels après restauration des valeurs
    setTimeout(() => {
        initializeQuestionStates();
        updateQuestionCounter();
        console.log('✅ [RESTAURATION] États visuels mis à jour après restauration des réponses dynamiques');
        
        // Debug final : vérifier l'état des radios après restauration
        console.log('🔍 [RESTAURATION] État final des radios:');
        document.querySelectorAll('input[type="radio"]:checked').forEach(radio => {
            console.log(`  ✓ ${radio.getAttribute('data-question')}: ${radio.value} (name: ${radio.name})`);
        });
    // Injection photo point (sécurisée) après restauration
    try {
        // Désactivé si au moins une icône active déjà présente (évite spam INJECT:0)
        const alreadyActive = document.querySelectorAll('.photo-point-icon.active').length;
        if (alreadyActive > 0) return;
        const storeVerifs = (window.rondeStore && window.rondeStore.data && window.rondeStore.data.excelData && window.rondeStore.data.excelData.verifications) || {};
        let injected = 0;
        for (const eKey of Object.keys(storeVerifs)) {
            const eObj = storeVerifs[eKey];
            for (const vKey of Object.keys(eObj||{})) {
                const vObj = eObj[vKey];
                const qList = (vObj && vObj.questionsList) || [];
                for (const qs of qList) {
                    const target = verificationsParEtape[eKey] && verificationsParEtape[eKey][vKey] && (verificationsParEtape[eKey][vKey].questionsList || []).find(q => String(q.numero) === String(qs.numero));
                    if (target && !target.photoPointPath && qs.photoPointPath) {
                        target.photoPointPath = qs.photoPointPath;
                        target.photo_point_de_controle = qs.photoPointPath;
                        injected++;
                    }
                }
            }
        }
            if (injected && ipcRenderer) ipcRenderer.send('photo-point-log', { step: etapeNumero, verif: verifNumero + 1, question: 'ALL', status: `INJECT:${injected}` });
        } catch (e) {
            console.warn('[PHOTO POINT][INJECT] Erreur:', e);
        }
    }); // fin setTimeout restauration
}

// --- Gestion caméra/photo via getUserMedia ---

function openCameraModal() {
    const cameraModal = document.getElementById('cameraModal');
    const cameraVideo = document.getElementById('cameraVideo');
    const cameraPhotoPreview = document.getElementById('cameraPhotoPreview');
    const cameraModalActions = document.getElementById('cameraModalActions');
    const cameraValidateActions = document.getElementById('cameraValidateActions');
    cameraPhotoPreview.style.display = 'none';
    cameraPhotoPreview.src = '';
    cameraModalActions.style.display = 'flex';
    cameraValidateActions.style.display = 'none';
    cameraModal.style.display = 'flex';
    capturedPhotoData = null;
    // Démarrer la caméra
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        .then(stream => {
            cameraStream = stream;
            cameraVideo.srcObject = stream;
            cameraVideo.play();
        })
        .catch(err => {
            showStatusMessage('Impossible d\'accéder à la caméra : ' + err, 'error');
            closeCameraModal();
        });
}

function closeCameraModal() {
    const cameraModal = document.getElementById('cameraModal');
    const cameraVideo = document.getElementById('cameraVideo');
    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
    }
    cameraVideo.srcObject = null;
    cameraModal.style.display = 'none';
}

function showPhotoPreview(dataUrl) {
    const cameraVideo = document.getElementById('cameraVideo');
    const cameraPhotoPreview = document.getElementById('cameraPhotoPreview');
    const cameraModalActions = document.getElementById('cameraModalActions');
    const cameraValidateActions = document.getElementById('cameraValidateActions');
    cameraVideo.style.display = 'none';
    cameraPhotoPreview.style.display = 'block';
    cameraPhotoPreview.src = dataUrl;
    cameraModalActions.style.display = 'none';
    cameraValidateActions.style.display = 'flex';
}

function showVideoPreview() {
    const cameraVideo = document.getElementById('cameraVideo');
    const cameraPhotoPreview = document.getElementById('cameraPhotoPreview');
    const cameraModalActions = document.getElementById('cameraModalActions');
    const cameraValidateActions = document.getElementById('cameraValidateActions');
    cameraVideo.style.display = 'block';
    cameraPhotoPreview.style.display = 'none';
    cameraModalActions.style.display = 'flex';
    cameraValidateActions.style.display = 'none';
}

function initCameraEvents() {
    const takePhotoBtn = document.getElementById('takePhotoBtn');
    const attachImageBtn = document.getElementById('attachImageBtn');
    const attachImageInput = document.getElementById('attachImageInput');
    const cameraModal = document.getElementById('cameraModal');
    const takePhotoCaptureBtn = document.getElementById('takePhotoCaptureBtn');
    const closeCameraModalBtn = document.getElementById('closeCameraModalBtn');
    const validatePhotoBtn = document.getElementById('validatePhotoBtn');
    const retakePhotoBtn = document.getElementById('retakePhotoBtn');
    const cameraPhotoPreview = document.getElementById('cameraPhotoPreview');
    // Lightbox
    const photoLightbox = document.getElementById('photoLightbox');
    const lightboxPhoto = document.getElementById('lightboxPhoto');
    const deletePhotoBtn = document.getElementById('deletePhotoBtn');
    const replacePhotoBtn = document.getElementById('replacePhotoBtn');
    const closeLightboxBtn = document.getElementById('closeLightboxBtn');

    if (takePhotoBtn && !takePhotoBtn.hasAttribute('data-event-attached')) {
        takePhotoBtn.addEventListener('click', (e) => {
            e.preventDefault();
            openCameraModal();
        });
        takePhotoBtn.setAttribute('data-event-attached', 'true');
    }
    
    if (attachImageBtn && attachImageInput && !attachImageBtn.hasAttribute('data-event-attached')) {
        attachImageBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            console.log('[PHOTO] Bouton "Joindre une image" cliqué');
            attachImageInput.value = '';
            attachImageInput.click();
        });
        attachImageBtn.setAttribute('data-event-attached', 'true');
        
        if (!attachImageInput.hasAttribute('data-event-attached')) {
        attachImageInput.onchange = function (event) {
            if (attachImageInput.files && attachImageInput.files[0]) {
                    console.log('[PHOTO] Fichier sélectionné:', attachImageInput.files[0].name);
                const file = attachImageInput.files[0];
                const reader = new FileReader();
                reader.onload = function (e) {
                    savePhotoToVerification(e.target.result);
                };
                reader.readAsDataURL(file);
            }
        };
            attachImageInput.setAttribute('data-event-attached', 'true');
    }
    }
    if (takePhotoCaptureBtn && !takePhotoCaptureBtn.hasAttribute('data-event-attached')) {
        takePhotoCaptureBtn.addEventListener('click', (e) => {
            e.preventDefault();
            // Capture la photo
            const cameraVideo = document.getElementById('cameraVideo');
            const cameraCanvas = document.getElementById('cameraCanvas');
            cameraCanvas.width = cameraVideo.videoWidth;
            cameraCanvas.height = cameraVideo.videoHeight;
            cameraCanvas.getContext('2d').drawImage(cameraVideo, 0, 0);
            const dataUrl = cameraCanvas.toDataURL('image/png');
            capturedPhotoData = dataUrl;
            showPhotoPreview(dataUrl);
        });
        takePhotoCaptureBtn.setAttribute('data-event-attached', 'true');
    }
    if (closeCameraModalBtn && !closeCameraModalBtn.hasAttribute('data-event-attached')) {
        closeCameraModalBtn.addEventListener('click', (e) => {
            e.preventDefault();
            closeCameraModal();
        });
        closeCameraModalBtn.setAttribute('data-event-attached', 'true');
    }
    if (validatePhotoBtn && !validatePhotoBtn.hasAttribute('data-event-attached')) {
        validatePhotoBtn.addEventListener('click', (e) => {
            e.preventDefault();
            
            // PROTECTION : Éviter les clics multiples en désactivant temporairement le bouton
            if (validatePhotoBtn.disabled) {
                console.log('[PHOTO VALIDATE] Bouton déjà cliqué, ignorer');
                return;
            }
            
            validatePhotoBtn.disabled = true;
            console.log('[PHOTO VALIDATE] Bouton cliqué, désactivation temporaire');
            
            savePhotoToVerification(capturedPhotoData || null);
            
            // Forcer la fermeture de la modale
            const cameraModal = document.getElementById('cameraModal');
            if (cameraModal) {
                cameraModal.style.display = 'none';
            }
            // Arrêter le flux vidéo si besoin
            if (cameraStream) {
                cameraStream.getTracks().forEach(track => track.stop());
                cameraStream = null;
            }
            const cameraVideo = document.getElementById('cameraVideo');
            if (cameraVideo) {
                cameraVideo.srcObject = null;
            }
            
            console.log('[PHOTO VALIDATE] Modale caméra fermée après validation');
            
            // Réactiver le bouton après un délai
            setTimeout(() => {
                validatePhotoBtn.disabled = false;
                console.log('[PHOTO VALIDATE] Bouton réactivé');
            }, 1000);
        });
        validatePhotoBtn.setAttribute('data-event-attached', 'true');
    }
    if (retakePhotoBtn && !retakePhotoBtn.hasAttribute('data-event-attached')) {
        retakePhotoBtn.addEventListener('click', (e) => {
            e.preventDefault();
            showVideoPreview();
        });
        retakePhotoBtn.setAttribute('data-event-attached', 'true');
    }
    // Miniature : clic = lightbox
    document.addEventListener('click', function (e) {
        if (e.target.classList.contains('photo-miniature')) {
            openPhotoLightbox(e.target.src);
        }
    });
    // Lightbox actions
    if (closeLightboxBtn) {
        closeLightboxBtn.addEventListener('click', () => {
            photoLightbox.style.display = 'none';
        });
    }
    if (deletePhotoBtn) {
        deletePhotoBtn.addEventListener('click', () => {
            savePhotoToVerification(null);
            photoLightbox.style.display = 'none';
        });
    }
    if (replacePhotoBtn) {
        replacePhotoBtn.addEventListener('click', () => {
            photoLightbox.style.display = 'none';
            openCameraModal();
        });
    }
}

function openPhotoLightbox(src) {
    const photoLightbox = document.getElementById('photoLightbox');
    const lightboxPhoto = document.getElementById('lightboxPhoto');
    lightboxPhoto.src = src;
    photoLightbox.style.display = 'flex';
}

// PROTECTION : Variable globale pour éviter les appels multiples
let savePhotoInProgress = false;

// === NOUVELLES FONCTIONS D'OPTIMISATION DES IMAGES ===

/**
 * Compresse une image via Canvas avec qualité et taille configurables
 * @param {string} dataUrl - Image en base64 
 * @param {number} maxWidth - Largeur max (défaut 1024px)
 * @param {number} quality - Qualité 0-1 (défaut 0.7)
 * @returns {Promise<string>} Image compressée en base64
 */
function compressImage(dataUrl, maxWidth = 1024, quality = 0.7) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            
            // Calculer les nouvelles dimensions en gardant le ratio
            let { width, height } = img;
            if (width > maxWidth) {
                height = (height * maxWidth) / width;
                width = maxWidth;
            }
            
            canvas.width = width;
            canvas.height = height;
            
            // Dessiner l'image redimensionnée
            ctx.drawImage(img, 0, 0, width, height);
            
            // Convertir en base64 avec compression
            const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
            console.log(`[IMAGE COMPRESS] ${img.width}x${img.height} → ${width}x${height}, qualité ${quality}`);
            resolve(compressedDataUrl);
        };
        img.src = dataUrl;
    });
}

/**
 * Sauvegarde instantanée locale + affichage + upload arrière-plan
 * @param {string} dataUrl - Image compressée en base64
 */
async function savePhotoOptimized(dataUrl) {
    if (savePhotoInProgress) {
        console.log('[PHOTO SAVE] Sauvegarde déjà en cours, ignorer');
        return;
    }
    savePhotoInProgress = true;
    
    if (!verificationActuelle) {
        savePhotoInProgress = false;
        return;
    }
   
    if (!verificationActuelle.photos) {
        verificationActuelle.photos = [];
    }
    
    try {
        console.log('[PHOTO SAVE] Début sauvegarde optimisée');
        
        // 1. COMPRESSION IMMÉDIATE
        const startCompress = performance.now();
        const compressedDataUrl = await compressImage(dataUrl, 1024, 0.7);
        const compressTime = Math.round(performance.now() - startCompress);
        console.log(`[PHOTO SAVE] Compression terminée en ${compressTime}ms`);
        
        // 2. SAUVEGARDE LOCALE INSTANTANÉE
        const startSave = performance.now();
        const localResult = await ipcRenderer.invoke('save-image-file', {
            imageData: compressedDataUrl,
            rondeId: rondeId
        });
        const saveTime = Math.round(performance.now() - startSave);
        
        if (!localResult || !localResult.filePath) {
            throw new Error('Erreur sauvegarde locale');
        }
        
        console.log(`[PHOTO SAVE] Sauvegarde locale en ${saveTime}ms: ${localResult.filePath}`);
        
        // 3. RÉCUPÉRER LE DATAURL POUR L'AFFICHAGE (nécessaire en mode offline/sandbox)
        let displayDataUrl = compressedDataUrl; // Utiliser le dataURL compressé directement
        try {
            // Essayer de récupérer via IPC si le chemin est disponible
            if (localResult.filePath) {
                const retrievedDataUrl = await ipcRenderer.invoke('get-photo-data-url', localResult.filePath);
                if (retrievedDataUrl) {
                    displayDataUrl = retrievedDataUrl;
                }
            }
        } catch (e) {
            console.warn('[PHOTO SAVE] Impossible de récupérer dataURL via IPC, utilisation du dataURL compressé:', e);
        }
        
        // 4. AJOUT À L'INTERFACE (utiliser le chemin pour référence, dataURL pour affichage)
        const photoReference = localResult.filePath; // Stocker le chemin pour référence
        
        // Éviter doublons
        if (!verificationActuelle.photos.some(p => p.includes(localResult.filename) || p === photoReference)) {
            verificationActuelle.photos.push(photoReference);
            console.log(`[PHOTO SAVE] Photo ajoutée: ${verificationActuelle.photos.length} photos`);
        }
        
        // 5. AFFICHAGE INSTANTANÉ AVEC DATAURL
        await afficherMiniaturePhotoOptimized(displayDataUrl, localResult.filename, true); // true = uploading
        sauvegarderVerification();
        
        // 6. UPLOAD MINIO EN ARRIÈRE-PLAN (non-bloquant)
        uploadToMinioBackground(localResult.filePath, localResult.filename);
        
        showStatusMessage('Photo ajoutée !', 'success');
        
    } catch (error) {
        console.error('[PHOTO SAVE] Erreur optimisée:', error);
        showStatusMessage(`Erreur: ${error.message}`, 'error');
    } finally {
        savePhotoInProgress = false;
    }
}

/**
 * Upload vers MinIO en arrière-plan sans bloquer l'UI
 * @param {string} filePath - Chemin local du fichier
 * @param {string} filename - Nom du fichier pour identification UI
 */
async function uploadToMinioBackground(filePath, filename) {
    try {
        console.log(`[MINIO UPLOAD] Début upload arrière-plan: ${filename}`);
        
        const result = await ipcRenderer.invoke('upload-image-minio', {
            filePath: filePath,
            rondeId: rondeId
        });
        
        if (result && result.success) {
            console.log(`[MINIO UPLOAD] Succès: ${filename}`);
            // Mettre à jour l'UI pour retirer le spinner
            updatePhotoUploadStatus(filename, true);
            } else {
            console.error(`[MINIO UPLOAD] Échec: ${filename}`, result?.error);
            updatePhotoUploadStatus(filename, false);
            }
        
        } catch (error) {
        console.error(`[MINIO UPLOAD] Erreur: ${filename}`, error);
        updatePhotoUploadStatus(filename, false);
    }
}

/**
 * Met à jour le statut d'upload d'une photo (spinner → succès/erreur)
 * @param {string} filename - Nom du fichier à mettre à jour
 * @param {boolean} success - Succès ou échec de l'upload
 */
function updatePhotoUploadStatus(filename, success) {
    const miniatureBlock = document.querySelector('.photo-miniature-block');
    if (!miniatureBlock) return;
    
    // Chercher la miniature correspondante
    const wrappers = miniatureBlock.querySelectorAll('[data-filename]');
    for (const wrapper of wrappers) {
        if (wrapper.dataset.filename === filename) {
            const statusIcon = wrapper.querySelector('.upload-status');
            if (statusIcon) {
                statusIcon.remove();
            }
            
            // Ajouter l'icône de statut
            const icon = document.createElement('div');
            icon.className = 'upload-status';
            icon.style.cssText = 'position: absolute; bottom: 5px; left: 5px; width: 16px; height: 16px; display: flex; align-items: center; justify-content: center; border-radius: 50%; font-size: 10px;';
            
            if (success) {
                icon.style.background = 'rgba(34, 197, 94, 0.9)';
                icon.style.color = 'white';
                icon.innerHTML = '<i class="fas fa-check"></i>';
                icon.title = 'Synchronisé avec le serveur';
            } else {
                icon.style.background = 'rgba(239, 68, 68, 0.9)';
                icon.style.color = 'white';
                icon.innerHTML = '<i class="fas fa-exclamation"></i>';
                icon.title = 'Erreur de synchronisation';
            }
            
            wrapper.appendChild(icon);
            console.log(`[PHOTO STATUS] Statut mis à jour pour ${filename}: ${success ? 'succès' : 'échec'}`);
            break;
        }
    }
}

/**
 * Affichage optimisé des miniatures avec spinner de synchronisation
 * @param {string} imageUrl - URL de l'image (file:// ou data:)
 * @param {string} filename - Nom du fichier pour tracking
 * @param {boolean} uploading - Si l'upload est en cours
 */
async function afficherMiniaturePhotoOptimized(imageUrl, filename, uploading = false) {
    console.log('[AFFICHAGE PHOTO] Début affichage miniature:', filename, 'URL:', imageUrl ? imageUrl.substring(0, 50) + '...' : 'null');
    let photoSection = document.querySelector('.photo-buttons-section .section-content');
    if (!photoSection) {
        console.error('[AFFICHAGE PHOTO] Section photo introuvable! Sélecteur: .photo-buttons-section .section-content');
        // Essayer de trouver la section autrement
        const photoButtonsSection = document.querySelector('.photo-buttons-section');
        if (photoButtonsSection) {
            console.log('[AFFICHAGE PHOTO] Section .photo-buttons-section trouvée, création de .section-content');
            let sectionContent = photoButtonsSection.querySelector('.section-content');
            if (!sectionContent) {
                sectionContent = document.createElement('div');
                sectionContent.className = 'section-content';
                photoButtonsSection.appendChild(sectionContent);
            }
            // Utiliser la section créée
            photoSection = sectionContent;
        } else {
            console.error('[AFFICHAGE PHOTO] Section .photo-buttons-section introuvable!');
            return;
        }
    }

    let miniatureBlock = photoSection.querySelector('.photo-miniature-block');
    if (!miniatureBlock) {
        miniatureBlock = document.createElement('div');
        miniatureBlock.className = 'photo-miniature-block';
        miniatureBlock.style.cssText = 'display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px;';
        photoSection.appendChild(miniatureBlock);
        console.log('[AFFICHAGE PHOTO] Bloc miniature créé');
    }
    
    // Créer la miniature
    const wrapper = document.createElement('div');
    wrapper.className = 'photo-wrapper';
    wrapper.dataset.filename = filename;
    wrapper.style.cssText = 'position: relative; display: inline-block; margin: 5px;';
    
    const img = document.createElement('img');
    img.src = imageUrl;
    img.className = 'photo-miniature';
    img.style.cssText = 'max-width: 90px; max-height: 90px; border-radius: 8px; cursor: pointer; border: 2px solid #e5e7eb;';
    img.addEventListener('click', () => openPhotoLightbox(imageUrl));
    
    // Bouton suppression
    const delBtn = document.createElement('div');
    delBtn.innerHTML = '<i class="fas fa-times"></i>';
    delBtn.title = 'Supprimer la photo';
    delBtn.style.cssText = 'position: absolute; top: 5px; right: 5px; width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.6); color: white; border-radius: 50%; cursor: pointer; transition: background 0.2s;';
    delBtn.onmouseover = () => delBtn.style.background = 'rgba(255,0,0,0.8)';
    delBtn.onmouseout = () => delBtn.style.background = 'rgba(0,0,0,0.6)';
    
    delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        // Supprimer de la liste et du DOM
        verificationActuelle.photos = verificationActuelle.photos.filter(p => !p.includes(filename));
        wrapper.remove();
        sauvegarderVerification();
        console.log(`[PHOTO] Photo supprimée: ${filename}`);
    });
    
    // Spinner d'upload si nécessaire
    if (uploading) {
        const spinner = document.createElement('div');
        spinner.className = 'upload-status';
        spinner.style.cssText = 'position: absolute; bottom: 5px; left: 5px; width: 16px; height: 16px; display: flex; align-items: center; justify-content: center; background: rgba(59, 130, 246, 0.9); color: white; border-radius: 50%; font-size: 10px;';
        spinner.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        spinner.title = 'Synchronisation en cours...';
        wrapper.appendChild(spinner);
    }
    
    wrapper.appendChild(img);
    wrapper.appendChild(delBtn);
    miniatureBlock.appendChild(wrapper);
    
    console.log(`[PHOTO] Miniature optimisée ajoutée: ${filename}`);
}

async function savePhotoToVerification(dataUrl) {
    // REDIRECTION VERS LA VERSION OPTIMISÉE
    if (dataUrl === null) {
        // Logique de suppression - vide le tableau
        console.log('[PHOTO SAVE] Suppression toutes les photos');
        if (verificationActuelle) {
            verificationActuelle.photos = [];
            await afficherMiniaturePhoto(); // Utilise l'ancienne fonction pour la suppression
            sauvegarderVerification();
        }
        return;
    }
    
    // Utiliser la nouvelle version optimisée pour l'ajout
    await savePhotoOptimized(dataUrl);
}

async function afficherMiniaturePhoto() {
    const photoSection = document.querySelector('.photo-buttons-section .section-content');
    if (!photoSection) return;

    // CORRECTION : Supprimer COMPLÈTEMENT le bloc existant pour éviter les doublons
    const existingBlock = photoSection.querySelector('.photo-miniature-block');
    if (existingBlock) {
        existingBlock.remove();
    }
    
    // PROTECTION : Éviter les appels simultanés avec une variable globale
    if (window.photoDisplayInProgress) {
        console.log('[PHOTO] Affichage déjà en cours, évite le doublon');
        return;
    }
    window.photoDisplayInProgress = true;
    
    const photosToShow = verificationActuelle ? verificationActuelle.photos || [] : [];
    if (!Array.isArray(photosToShow) || photosToShow.length === 0) {
        console.log('[PHOTO] Aucune photo à afficher');
        window.photoDisplayInProgress = false;
        return;
    }

    console.log(`[PHOTO] Affichage de ${photosToShow.length} photo(s)`);
    
    // Créer le nouveau bloc miniatures
    const miniatureBlock = document.createElement('div');
    miniatureBlock.className = 'photo-miniature-block';
    miniatureBlock.style.cssText = 'display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px;';
    
    // Traitement séquentiel pour éviter les doublons
    for (let i = 0; i < photosToShow.length; i++) {
        const photoPath = photosToShow[i];
        if (typeof photoPath !== 'string' || !photoPath) {
            console.log(`[PHOTO DEBUG] Chemin invalide à l'index ${i}:`, photoPath);
            continue;
        }
        
        console.log(`[PHOTO DEBUG] Tentative chargement photo ${i + 1}: ${photoPath}`);
        
        try {
            // CORRECTION : Enlever le préfixe file:// si présent
            let cleanPath = photoPath;
            if (photoPath.startsWith('file://')) {
                cleanPath = photoPath.replace('file://', '').replace(/\//g, '\\');
                console.log(`[PHOTO DEBUG] Conversion file:// → ${cleanPath}`);
            }
            
            const dataUrl = await ipcRenderer.invoke('get-photo-data-url', cleanPath);
            console.log(`[PHOTO DEBUG] Résultat get-photo-data-url pour ${cleanPath}:`, dataUrl ? 'OK' : 'FAILED');
            
            if (dataUrl) {
                const wrapper = document.createElement('div');
                wrapper.style.cssText = 'position: relative; display: inline-block; margin: 5px;';
                
        const img = document.createElement('img');
                img.src = dataUrl;
        img.className = 'photo-miniature';
                img.style.cssText = 'max-width: 90px; max-height: 90px; border-radius: 8px; cursor: pointer;';
                img.addEventListener('click', () => openPhotoLightbox(dataUrl));
                
        const delBtn = document.createElement('div');
        delBtn.innerHTML = '<i class="fas fa-times"></i>';
        delBtn.title = 'Supprimer la photo';
                delBtn.style.cssText = 'position: absolute; top: 5px; right: 5px; width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.6); color: white; border-radius: 50%; cursor: pointer; transition: background 0.2s;';
                delBtn.onmouseover = () => delBtn.style.background = 'rgba(255,0,0,0.8)';
                delBtn.onmouseout = () => delBtn.style.background = 'rgba(0,0,0,0.6)';
                
                delBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
                    console.log(`[PHOTO] Suppression de la photo ${i + 1}`);
                    verificationActuelle.photos = verificationActuelle.photos.filter(p => p !== photoPath);
                    // Attendre un peu pour éviter les conflits
                    setTimeout(async () => {
                    await afficherMiniaturePhoto();
                    sauvegarderVerification();
                    }, 100);
        });
        
        wrapper.appendChild(img);
        wrapper.appendChild(delBtn);
        miniatureBlock.appendChild(wrapper);
                
                console.log(`[PHOTO] Miniature ${i + 1} ajoutée`);
            }
        } catch (error) {
            console.error(`Erreur lors de l'affichage de la miniature ${i + 1} pour ${photoPath}:`, error);
        }
    }
    
    // Ajouter le bloc au DOM seulement à la fin
    photoSection.appendChild(miniatureBlock);
    
    // Libérer le verrou
    window.photoDisplayInProgress = false;
    console.log(`[PHOTO] Affichage terminé : ${miniatureBlock.children.length} miniature(s) créée(s)`);
}// Sauvegarde automatique de la vérification en cours lors de la fermeture ou du rechargement de la page
window.onbeforeunload = () => {
    sauvegarderVerification();
};

// === NOUVELLES FONCTIONS D'OPTIMISATION DES IMAGES ===

/**
 * Compresse une image via Canvas avec qualité et taille configurables
 * @param {string} dataUrl - Image en base64 
 * @param {number} maxWidth - Largeur max (défaut 1024px)
 * @param {number} quality - Qualité 0-1 (défaut 0.7)
 * @returns {Promise<string>} Image compressée en base64
 */
function compressImage(dataUrl, maxWidth = 1024, quality = 0.7) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            
            // Calculer les nouvelles dimensions en gardant le ratio
            let { width, height } = img;
            if (width > maxWidth) {
                height = (height * maxWidth) / width;
                width = maxWidth;
            }
            
            canvas.width = width;
            canvas.height = height;
            
            // Dessiner l'image redimensionnée
            ctx.drawImage(img, 0, 0, width, height);
            
            // Convertir en base64 avec compression
            const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
            console.log(`[IMAGE COMPRESS] ${img.width}x${img.height} → ${width}x${height}, qualité ${quality}`);
            resolve(compressedDataUrl);
        };
        img.src = dataUrl;
    });
}

/**
 * Sauvegarde instantanée locale + affichage + upload arrière-plan
 * @param {string} dataUrl - Image compressée en base64
 */
async function savePhotoOptimized(dataUrl) {
    if (savePhotoInProgress) {
        console.log('[PHOTO SAVE] Sauvegarde déjà en cours, ignorer');
        return;
    }
    savePhotoInProgress = true;
    
    if (!verificationActuelle) {
        savePhotoInProgress = false;
        return;
    }
    
    if (!verificationActuelle.photos) {
        verificationActuelle.photos = [];
    }
    
    try {
        console.log('[PHOTO SAVE] Début sauvegarde optimisée');
        
        // 1. COMPRESSION IMMÉDIATE
        const startCompress = performance.now();
        const compressedDataUrl = await compressImage(dataUrl, 1024, 0.7);
        const compressTime = Math.round(performance.now() - startCompress);
        console.log(`[PHOTO SAVE] Compression terminée en ${compressTime}ms`);
        
        // 2. SAUVEGARDE LOCALE INSTANTANÉE
        const startSave = performance.now();
        const localResult = await ipcRenderer.invoke('save-image-file', {
            imageData: compressedDataUrl,
            rondeId: rondeId
        });
        const saveTime = Math.round(performance.now() - startSave);
        
        if (!localResult || !localResult.filePath) {
            throw new Error('Erreur sauvegarde locale');
        }
        
        console.log(`[PHOTO SAVE] Sauvegarde locale en ${saveTime}ms: ${localResult.filePath}`);
        
        // 3. RÉCUPÉRER LE DATAURL POUR L'AFFICHAGE (nécessaire en mode offline/sandbox)
        let displayDataUrl = compressedDataUrl; // Utiliser le dataURL compressé directement
        try {
            // Essayer de récupérer via IPC si le chemin est disponible
            if (localResult.filePath) {
                const retrievedDataUrl = await ipcRenderer.invoke('get-photo-data-url', localResult.filePath);
                if (retrievedDataUrl) {
                    displayDataUrl = retrievedDataUrl;
                }
            }
        } catch (e) {
            console.warn('[PHOTO SAVE] Impossible de récupérer dataURL via IPC, utilisation du dataURL compressé:', e);
        }
        
        // 4. AJOUT À L'INTERFACE (utiliser le chemin pour référence, dataURL pour affichage)
        const photoReference = localResult.filePath; // Stocker le chemin pour référence
        
        // Éviter doublons
        if (!verificationActuelle.photos.some(p => p.includes(localResult.filename) || p === photoReference)) {
            verificationActuelle.photos.push(photoReference);
            console.log(`[PHOTO SAVE] Photo ajoutée: ${verificationActuelle.photos.length} photos`);
        }
        
        // 5. AFFICHAGE INSTANTANÉ AVEC DATAURL
        await afficherMiniaturePhotoOptimized(displayDataUrl, localResult.filename, true); // true = uploading
        sauvegarderVerification();
        
        // 6. UPLOAD MINIO EN ARRIÈRE-PLAN (non-bloquant)
        uploadToMinioBackground(localResult.filePath, localResult.filename);
        
        showStatusMessage('Photo ajoutée !', 'success');
        
    } catch (error) {
        console.error('[PHOTO SAVE] Erreur optimisée:', error);
        showStatusMessage(`Erreur: ${error.message}`, 'error');
    } finally {
        savePhotoInProgress = false;
    }
}

/**
 * Upload vers MinIO en arrière-plan sans bloquer l'UI
 * @param {string} filePath - Chemin local du fichier
 * @param {string} filename - Nom du fichier pour identification UI
 */
async function uploadToMinioBackground(filePath, filename) {
    try {
        console.log(`[MINIO UPLOAD] Début upload arrière-plan: ${filename}`);
        
        const result = await ipcRenderer.invoke('upload-image-minio', {
            filePath: filePath,
            rondeId: rondeId
        });
        
        if (result && result.success) {
            console.log(`[MINIO UPLOAD] Succès: ${filename}`);
            // Mettre à jour l'UI pour retirer le spinner
            updatePhotoUploadStatus(filename, true);
        } else {
            console.error(`[MINIO UPLOAD] Échec: ${filename}`, result?.error);
            updatePhotoUploadStatus(filename, false);
        }
        
    } catch (error) {
        console.error(`[MINIO UPLOAD] Erreur: ${filename}`, error);
        updatePhotoUploadStatus(filename, false);
    }
}

/**
 * Met à jour le statut d'upload d'une photo (spinner → succès/erreur)
 * @param {string} filename - Nom du fichier à mettre à jour
 * @param {boolean} success - Succès ou échec de l'upload
 */
function updatePhotoUploadStatus(filename, success) {
    const miniatureBlock = document.querySelector('.photo-miniature-block');
    if (!miniatureBlock) return;
    
    // Chercher la miniature correspondante
    const wrappers = miniatureBlock.querySelectorAll('[data-filename]');
    for (const wrapper of wrappers) {
        if (wrapper.dataset.filename === filename) {
            const statusIcon = wrapper.querySelector('.upload-status');
            if (statusIcon) {
                statusIcon.remove();
            }
            
            // Ajouter l'icône de statut
            const icon = document.createElement('div');
            icon.className = 'upload-status';
            icon.style.cssText = 'position: absolute; bottom: 5px; left: 5px; width: 16px; height: 16px; display: flex; align-items: center; justify-content: center; border-radius: 50%; font-size: 10px;';
            
            if (success) {
                icon.style.background = 'rgba(34, 197, 94, 0.9)';
                icon.style.color = 'white';
                icon.innerHTML = '<i class="fas fa-check"></i>';
                icon.title = 'Synchronisé avec le serveur';
            } else {
                icon.style.background = 'rgba(239, 68, 68, 0.9)';
                icon.style.color = 'white';
                icon.innerHTML = '<i class="fas fa-exclamation"></i>';
                icon.title = 'Erreur de synchronisation';
            }
            
            wrapper.appendChild(icon);
            console.log(`[PHOTO STATUS] Statut mis à jour pour ${filename}: ${success ? 'succès' : 'échec'}`);
            break;
        }
    }
}

/**
 * Affichage optimisé des miniatures avec spinner de synchronisation
 * @param {string} imageUrl - URL de l'image (file:// ou data:)
 * @param {string} filename - Nom du fichier pour tracking
 * @param {boolean} uploading - Si l'upload est en cours
 */
async function afficherMiniaturePhotoOptimized(imageUrl, filename, uploading = false) {
    const photoSection = document.querySelector('.photo-buttons-section .section-content');
    if (!photoSection) return;
    
    let miniatureBlock = photoSection.querySelector('.photo-miniature-block');
    if (!miniatureBlock) {
        miniatureBlock = document.createElement('div');
        miniatureBlock.className = 'photo-miniature-block';
        miniatureBlock.style.cssText = 'display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px;';
        photoSection.appendChild(miniatureBlock);
    }
    
    // Créer la miniature
    const wrapper = document.createElement('div');
    wrapper.className = 'photo-wrapper';
    wrapper.dataset.filename = filename;
    wrapper.style.cssText = 'position: relative; display: inline-block; margin: 5px;';
    
    const img = document.createElement('img');
    img.src = imageUrl;
    img.className = 'photo-miniature';
    img.style.cssText = 'max-width: 90px; max-height: 90px; border-radius: 8px; cursor: pointer; border: 2px solid #e5e7eb;';
    img.addEventListener('click', () => openPhotoLightbox(imageUrl));
    
    // Bouton suppression
    const delBtn = document.createElement('div');
    delBtn.innerHTML = '<i class="fas fa-times"></i>';
    delBtn.title = 'Supprimer la photo';
    delBtn.style.cssText = 'position: absolute; top: 5px; right: 5px; width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.6); color: white; border-radius: 50%; cursor: pointer; transition: background 0.2s;';
    delBtn.onmouseover = () => delBtn.style.background = 'rgba(255,0,0,0.8)';
    delBtn.onmouseout = () => delBtn.style.background = 'rgba(0,0,0,0.6)';
    
    delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        // Supprimer de la liste et du DOM
        verificationActuelle.photos = verificationActuelle.photos.filter(p => !p.includes(filename));
        wrapper.remove();
        sauvegarderVerification();
        console.log(`[PHOTO] Photo supprimée: ${filename}`);
    });
    
    // Spinner d'upload si nécessaire
    if (uploading) {
        const spinner = document.createElement('div');
        spinner.className = 'upload-status';
        spinner.style.cssText = 'position: absolute; bottom: 5px; left: 5px; width: 16px; height: 16px; display: flex; align-items: center; justify-content: center; background: rgba(59, 130, 246, 0.9); color: white; border-radius: 50%; font-size: 10px;';
        spinner.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        spinner.title = 'Synchronisation en cours...';
        wrapper.appendChild(spinner);
    }
    
    wrapper.appendChild(img);
    wrapper.appendChild(delBtn);
    miniatureBlock.appendChild(wrapper);
    
    console.log(`[PHOTO] Miniature optimisée ajoutée: ${filename}`);
}

// === MODIFICATION DE LA FONCTION EXISTANTE ===

async function savePhotoToVerification(dataUrl) {
    // REDIRECTION VERS LA VERSION OPTIMISÉE
    if (dataUrl === null) {
        // Logique de suppression - vide le tableau
        console.log('[PHOTO SAVE] Suppression toutes les photos');
        if (verificationActuelle) {
            verificationActuelle.photos = [];
            await afficherMiniaturePhoto(); // Utilise l'ancienne fonction pour la suppression
            sauvegarderVerification();
        }
        return;
    }
    
    // Utiliser la nouvelle version optimisée pour l'ajout
    await savePhotoOptimized(dataUrl);
}

// Initialisation robuste des étapes pour la page de vérification
if (window.rondeStore && typeof window.rondeStore.getEtapes === 'function' && window.rondeStore.isReady && window.rondeStore.isReady()) {
    etapesData = window.rondeStore.getEtapes();
    console.log('[DEBUG VERIF] etapesData chargé depuis store (optimisé) =', etapesData);
    if (!etapesData || etapesData.length === 0) {
        console.error('[ERREUR VERIF] Le store est prêt mais aucune étape n\'a été trouvée.');
        const stepsList = document.querySelector('.steps-list');
        if (stepsList) {
            stepsList.innerHTML = '<div style="color:red;padding:12px;">Erreur : aucune étape trouvée dans le store. Veuillez relancer la ronde.</div>';
        }
    }
} else {
    console.error('[ERREUR VERIF] Le store centralisé n\'est pas prêt ou absent. Impossible de charger les étapes.');
    const stepsList = document.querySelector('.steps-list');
    if (stepsList) {
        stepsList.innerHTML = '<div style="color:red;padding:12px;">Erreur : store non initialisé. Veuillez relancer la ronde.</div>';
    }
}

/**
 * Sauvegarde les mesures avec key_column en base de données
 */
async function sauvegarderMesuresEnBase() {
    try {
        console.log('🔍 [DEBUG] Début sauvegarderMesuresEnBase() - SAUVEGARDE DÉSACTIVÉE POUR ÉVITER LES DOUBLONS');
        console.log('🔍 [DEBUG] Les mesures seront sauvegardées uniquement à la fin de la ronde');
        
        // DÉSACTIVÉ : La sauvegarde des mesures est maintenant faite uniquement à la fin de la ronde
        // pour éviter les doublons. Cette fonction ne fait plus rien.
        
    } catch (error) {
        console.error('❌ [BDD] Erreur lors de la sauvegarde des mesures:', error);
    }
}

/**
 * Vérifie si toutes les vérifications de la ronde sont terminées
 * @returns {boolean} true si toutes les vérifications sont terminées
 */
function toutesVerificationsTerminees() {
    try {
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId];
        
        if (!rondeVerifications) {
            return false;
        }
        
        // Parcourir toutes les étapes et vérifications
        for (const [etapeKey, etapeVerifs] of Object.entries(rondeVerifications)) {
            for (const [verifKey, verifData] of Object.entries(etapeVerifs)) {
                if (!verifData.status || (verifData.status !== 'completed' && verifData.status !== 'skipped')) {
                    return false;
                }
            }
        }
        
        return true;
    } catch (error) {
        console.error('Erreur lors de la vérification de l\'état des vérifications:', error);
        return false;
    }
}



/**
 * Collecte toutes les mesures avec key_column pour l'export JSON
 * @returns {Array} Tableau des mesures avec key_column
 */
function collecterMesuresAvecKeyColumn() {
    try {
        const mesures = [];
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId];
        
        if (!rondeVerifications) {
            return mesures;
        }
        
        // Parcourir toutes les étapes et vérifications
        for (const [etapeKey, etapeVerifs] of Object.entries(rondeVerifications)) {
            for (const [verifKey, verifData] of Object.entries(etapeVerifs)) {
                if (verifData.dynamicAnswers) {
                    // Parcourir les réponses dynamiques
                    for (const [questionId, reponse] of Object.entries(verifData.dynamicAnswers)) {
                        // Chercher la question correspondante dans les données Excel
                        const etapeNum = parseInt(etapeKey);
                        const verifNum = parseInt(verifKey);
                        
                        if (verificationsParEtape[etapeNum] && verificationsParEtape[etapeNum][verifNum]) {
                            const verification = verificationsParEtape[etapeNum][verifNum];
                            const question = verification.questionsList.find(q => q.numero == questionId);
                            
                                                            if (question && question.type === 'mesure') {
                                // Fonction pour formater la date en français
                                function formatDateFrancais(date) {
                                    const jour = String(date.getDate()).padStart(2, '0');
                                    const mois = String(date.getMonth() + 1).padStart(2, '0');
                                    const annee = date.getFullYear();
                                    const heures = String(date.getHours()).padStart(2, '0');
                                    const minutes = String(date.getMinutes()).padStart(2, '0');
                                    const secondes = String(date.getSeconds()).padStart(2, '0');
                                    return `${jour}/${mois}/${annee} ${heures}:${minutes}:${secondes}`;
                                }
                                
                                const maintenant = new Date();
                                // Récupérer l'unité depuis la configuration
                                let unite = '';
                                if (question.options && question.options.unite) {
                                    unite = question.options.unite;
                                } else if (reponse.unite) {
                                    unite = reponse.unite;
                                }
                                
                                mesures.push({
                                    etape: etapeNum,
                                    verification: verifNum,
                                    question: question.titre,
                                    key_column: question.key_column,
                                    valeur: parseFloat(reponse.valeur) || 0,
                                    unite: unite,
                                    date_mesure: formatDateFrancais(maintenant),
                                    horodatage_precise: Math.floor(maintenant.getTime() / 1000) // Timestamp en secondes
                                });
                            }
                        }
                    }
                }
                
                // Traiter aussi les mesures classiques si elles existent
                if (verifData.measurements) {
                    for (const [key, valeur] of Object.entries(verifData.measurements)) {
                        // Pour les mesures classiques, on peut ajouter un mapping si nécessaire
                        // Pour l'instant, on les ignore car elles n'ont pas de key_column
                    }
                }
            }
        }
        
        return mesures;
    } catch (error) {
        console.error('Erreur lors de la collecte des mesures:', error);
        return [];
    }
}



/**
 * Sauvegarde toutes les mesures de la ronde en fin de ronde
 * DÉSACTIVÉ : Les mesures sont maintenant sauvegardées uniquement dans le rapport final
 * pour éviter les doublons
 */
async function sauvegarderToutesMesuresEnFinDeRonde() {
    try {
        console.log('💾 [MESURES FINALES] SAUVEGARDE DÉSACTIVÉE - Les mesures seront sauvegardées uniquement dans le rapport final');
        console.log('💾 [MESURES FINALES] Cette fonction ne fait plus rien pour éviter les doublons');
        
        // DÉSACTIVÉ : La sauvegarde des mesures est maintenant faite uniquement dans le rapport final
        // pour éviter les doublons. Cette fonction ne fait plus rien.
        
                            } catch (error) {
        console.error('💾 [MESURES FINALES] Erreur:', error);
    }
}

console.log('[DEBUG] JS verification.js chargé');

/**
 * Récupère l'ID numérique de la ronde à partir de son ID lisible
 * @param {string} idLisible - ID lisible de la ronde (ex: "A-0226")
 * @returns {Promise<number|null>} ID numérique de la ronde ou null si non trouvé
 */
async function getNumericRondeId(idLisible) {
    try {
        // Nettoyer l'ID avant de l'envoyer
        const cleanId = cleanRondeId(idLisible);
        console.log(`🧹 [DEBUG] Recherche ID numérique pour ID nettoyé: "${cleanId}"`);
        
        if (window.electronAPI && window.electronAPI.getRondeIdFromLisible) {
            const numericId = await window.electronAPI.getRondeIdFromLisible(cleanId);
            console.log(`🔍 [DEBUG] ID numérique récupéré pour ${cleanId}: ${numericId}`);
            return numericId;
        } else {
            console.warn('🔍 [DEBUG] API getRondeIdFromLisible non disponible');
            return null;
        }
    } catch (error) {
        console.error('❌ [DEBUG] Erreur lors de la récupération de l\'ID numérique:', error);
        return null;
    }
}

// ... code avant ...

// Fonction pour valider et terminer la ronde
async function validerEtTerminerRonde() {
    try {
        console.log('🏁 [TERMINER] Début de la finalisation de la ronde');
        
        // Afficher l'écran de chargement de finalisation
        const loadingScreen = document.getElementById('finalisationLoadingScreen');
        const progressFill = document.getElementById('finalisationProgress');
        const progressText = document.getElementById('finalisationProgressText');
        
        if (loadingScreen) {
            loadingScreen.style.display = 'flex';
            console.log('🔄 [TERMINER] Affichage de l\'écran de chargement de finalisation');
        }
        
        // Fonction pour mettre à jour la progression
        const updateProgress = (percent) => {
            if (progressFill) progressFill.style.width = `${percent}%`;
            if (progressText) progressText.textContent = `${percent}%`;
        };
        
        // 1. Récupérer l'ID de la ronde
        const rondeIdLisible = localStorage.getItem('rondeActuelleIdLisible') || rondeId;
        const heureFin = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); // timeZone supprimé pour utiliser l'heure locale
        const dateFin = getLocalDateTime();
        
        // CORRECTION : Sauvegarder l'heure de fin dans le localStorage
        localStorage.setItem('rondeActuelleHeureFin', heureFin);
        localStorage.setItem('rondeHeureFin', heureFin);
        localStorage.setItem('heureFin', heureFin);
        
        console.log('🏁 [TERMINER] Données de finalisation:', {
            rondeId: rondeIdLisible,
            dateFin,
            heureFin
        });
        
        // Progression 25% - Données préparées
        updateProgress(25);
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        // Progression 50% - Préparation en cours
        updateProgress(50);
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        // Progression 75% - Sauvegarde finale des données de vérifications
        updateProgress(75);
        
        // SAUVEGARDE FORCÉE : Sauvegarder ABSOLUMENT TOUT avant de finaliser
        console.log('💾 [TERMINER] Sauvegarde forcée de TOUTES les données (étape actuelle + historique)...');
        try {
            // 1. Sauvegarder l'étape actuelle immédiatement
            if (window.sauvegarderEtapeActuelle) {
                await window.sauvegarderEtapeActuelle();
                console.log('✅ [TERMINER] Étape actuelle sauvegardée');
            }
            
            // 2. Sauvegarder toutes les vérifications
            await sauvegarderToutesLesVerifications();
            console.log('✅ [TERMINER] Toutes les vérifications sauvegardées');
            
            // 3. Forcer la sauvegarde en base de données
            if (window.sauvegarderRondeEnCours) {
                await window.sauvegarderRondeEnCours();
                console.log('✅ [TERMINER] Ronde sauvegardée en base');
            }
            
            // 4. Attendre que toutes les sauvegardes soient terminées
            await new Promise(resolve => setTimeout(resolve, 500));
            
        } catch (error) {
            console.error('❌ [TERMINER] Erreur lors de la sauvegarde forcée:', error);
            // Continuer malgré l'erreur pour ne pas bloquer la finalisation
        }
        
        await new Promise(resolve => setTimeout(resolve, 500));
        
        // 2. Mettre à jour le statut de la ronde à "terminee" via IPC
        if (window.electron && window.electron.invoke) {
            console.log('🔌 [TERMINER] Appel IPC pour terminer la ronde...');
            
            try {
                const result = await window.electron.invoke('terminer-ronde', {
                    rondeId: rondeIdLisible,
                    dateFin,
                    heureFin
                });
                
                if (result && result.success) {
                    console.log('✅ [TERMINER] Ronde marquée comme terminée dans la base de données');
                } else {
                    console.error('❌ [TERMINER] Erreur lors de la finalisation:', result?.error);
                    throw new Error(result?.error || 'Erreur lors de la finalisation de la ronde');
                }
            } catch (ipcError) {
                console.error('❌ [TERMINER] Erreur IPC lors de la finalisation:', ipcError);
                throw new Error(`Erreur IPC: ${ipcError.message}`);
            }
        } else {
            console.warn('⚠️ [TERMINER] IPC non disponible, finalisation locale uniquement');
        }
        
        // 3. Exporter les données dans exports_comparaison (en arrière-plan)
        if (window.rondeStore && typeof window.rondeStore.exportForRapport === 'function') {
            const rapportData = window.rondeStore.exportForRapport(rondeIdLisible);
            if (window.electron && window.electron.invoke) {
                // Export en arrière-plan sans attendre
                window.electron.invoke('save-export-to-database', {
                        ronde_id: rondeIdLisible,
                        nom_fichier: `export_ronde_${rondeIdLisible}_${Date.now()}.json`,
                        contenu_json: JSON.stringify(rapportData),
                        taille_bytes: JSON.stringify(rapportData).length,
                        type_export: 'json'
                }).then(() => {
                    console.log('✅ [TERMINER] Export JSON sauvegardé en arrière-plan');
                }).catch(error => {
                    console.warn('⚠️ [TERMINER] Erreur lors de la sauvegarde de l\'export:', error);
                });
            }
        }
        
        // 4. Sauvegarder toutes les mesures de la ronde (en arrière-plan)
        if (typeof sauvegarderToutesMesuresEnFinDeRonde === 'function') {
            // Sauvegarde en arrière-plan sans attendre
            sauvegarderToutesMesuresEnFinDeRonde().then(() => {
                console.log('✅ [TERMINER] Mesures sauvegardées en arrière-plan');
            }).catch(error => {
                console.warn('⚠️ [TERMINER] Erreur lors de la sauvegarde des mesures:', error);
            });
        }
        
        // Progression 100% - Finalisation terminée
        updateProgress(100);
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        console.log('🎉 [TERMINER] Ronde finalisée avec succès');
        showStatusMessage('Ronde terminée avec succès !', 'success');
        
        // 5. Rediriger vers la page de rapport
        setTimeout(() => {
            window.location.href = 'rapport_ronde.html';
        }, 500);
        
    } catch (error) {
        console.error('❌ [TERMINER] Erreur lors de la finalisation de la ronde:', error);
        
        // Masquer l'écran de chargement en cas d'erreur
        const loadingScreen = document.getElementById('finalisationLoadingScreen');
        if (loadingScreen) {
            loadingScreen.style.display = 'none';
        }
        
        showStatusMessage(`Erreur lors de la finalisation: ${error.message}`, 'error');
    }
}
// ... code après ...

// Fonction pour mettre à jour la barre de progression globale (maintenant centralisée)
function updateGlobalProgressBar() {
    // Utiliser la fonction centralisée
    updateAllProgressBars();
}

// NOUVELLE FONCTION : Mettre à jour l'affichage du bouton (étape signature = "Valider et terminer" sinon "Continuer vers la signature")
function updateTerminerButton(totalDone, totalVerifications) {
    try {
        const terminerBtn = document.getElementById('terminerRondeBtn');
        const saveBtn = document.getElementById('saveVerificationBtn');
        
        if (!terminerBtn) {
            console.warn('[TERMINER BTN] Bouton terminerRondeBtn non trouvé');
            return;
        }
        
        if (isEtapeSignatureActive) {
            if (saveBtn) saveBtn.style.display = 'none';
            terminerBtn.style.display = 'inline-block';
            terminerBtn.innerHTML = '<i class="fas fa-check"></i> Valider et terminer la ronde';
            terminerBtn.style.backgroundColor = '#27ae60';
            terminerBtn.style.fontSize = '1.1em';
            terminerBtn.style.fontWeight = 'bold';
            return;
        }
        
        // Afficher "Continuer vers la signature" dès qu'on est à la dernière vérification (permettre de signer et partir même si tout n'est pas complété)
        const isLastVerif = isLastVerification();
        if (isLastVerif) {
            if (saveBtn) saveBtn.style.display = 'none';
            terminerBtn.style.display = 'inline-block';
            terminerBtn.innerHTML = '<i class="fas fa-signature"></i> Continuer vers la signature';
            terminerBtn.style.backgroundColor = '#27ae60';
            terminerBtn.style.fontSize = '1.1em';
            terminerBtn.style.fontWeight = 'bold';
            terminerBtn.style.animation = 'fadeInScale 0.5s ease-out';
        } else {
            terminerBtn.style.display = 'none';
            if (saveBtn) saveBtn.style.display = 'inline-block';
        }
        
    } catch (error) {
        console.error('[TERMINER BTN] Erreur lors de la mise à jour du bouton:', error);
    }
}

// NOUVELLE FONCTION : Initialiser les événements du bouton "Terminer la ronde"
function initializeTerminerButton() {
    try {
        const terminerBtn = document.getElementById('terminerRondeBtn');
        
        if (terminerBtn) {
            terminerBtn.removeEventListener('click', handleTerminerRonde);
            terminerBtn.addEventListener('click', handleTerminerRonde);
            console.log('✅ [TERMINER BTN] Événement de clic initialisé pour le bouton de finalisation');
        } else {
            console.warn('[TERMINER BTN] Bouton terminerRondeBtn non trouvé lors de l\'initialisation');
        }
    } catch (error) {
        console.error('[TERMINER BTN] Erreur lors de l\'initialisation du bouton:', error);
    }
}

/** Passe à l’étape "Signature de fin de ronde" (toujours en dernière, liée à toute la ronde) */
function goToEtapeSignature() {
    console.log('🏁 [SIGNATURE ÉTAPE] Passage à l’étape Signature de fin de ronde');
    isEtapeSignatureActive = true;
    updateTerminerButton(0, 0); // force refresh avec total pour afficher le bon libellé
    const progression = calculateProgression(etapesData, verificationsParEtape);
    if (typeof updateTerminerButton === 'function') {
        const total = progression.totalVerifications || 0;
        const done = progression.completedVerifications || 0;
        updateTerminerButton(done, total);
    }
    updateSidebar();
    genererContenuVerificationDynamique();
}

/** Affiche le contenu de l’étape Signature (vue principale, pas une modale) */
function renderEtapeSignatureContent() {
    const verificationBody = document.querySelector('.verification-body');
    if (!verificationBody) return;
    let operatorName = '';
    try {
        const u = JSON.parse(localStorage.getItem('user') || '{}');
        operatorName = (u.prenom && u.nom) ? (u.prenom + ' ' + u.nom) : (u.email || 'Opérateur');
    } catch (e) { operatorName = 'Opérateur'; }
    verificationBody.innerHTML = `
        <div class="etape-signature-content">
            <h3 class="signature-fin-ronde-title"><i class="fas fa-signature"></i> Signature de fin de ronde</h3>
            <p class="signature-fin-ronde-desc">Veuillez signer ci-dessous pour valider la clôture de la ronde. Cette signature engage l’opérateur pour l’ensemble de la ronde.</p>
            <div class="signature-fin-ronde-operator">
                <label>Signé par :</label>
                <span class="signature-fin-ronde-operator-name">${operatorName}</span>
            </div>
            <div class="signature-fin-ronde-pad-wrap">
                <canvas id="signatureFinRondeCanvasStep" class="signature-fin-ronde-canvas" width="560" height="220"></canvas>
                <div class="signature-fin-ronde-actions">
                    <button type="button" class="action-btn secondary" id="signatureFinRondeClearBtnStep"><i class="fas fa-eraser"></i> Effacer</button>
                </div>
            </div>
        </div>`;
    const canvas = document.getElementById('signatureFinRondeCanvasStep');
    if (canvas && canvas.getContext('2d')) {
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        let drawing = false, lastX = 0, lastY = 0;
        function getPos(e) {
            const rect = canvas.getBoundingClientRect();
            const scaleX = canvas.width / rect.width, scaleY = canvas.height / rect.height;
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;
            return { x: (clientX - rect.left) * scaleX, y: (clientY - rect.top) * scaleY };
        }
        function start(e) { e.preventDefault(); drawing = true; const p = getPos(e); lastX = p.x; lastY = p.y; }
        function move(e) {
            e.preventDefault();
            if (!drawing) return;
            const p = getPos(e);
            ctx.strokeStyle = '#1a1a1a'; ctx.lineWidth = 2; ctx.lineCap = 'round';
            ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(p.x, p.y); ctx.stroke();
            lastX = p.x; lastY = p.y;
        }
        function end(e) { e.preventDefault(); drawing = false; }
        canvas.addEventListener('pointerdown', start);
        canvas.addEventListener('pointermove', move);
        canvas.addEventListener('pointerup', end);
        canvas.addEventListener('pointerleave', end);
        const clearBtn = document.getElementById('signatureFinRondeClearBtnStep');
        if (clearBtn) clearBtn.onclick = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); };
    }
}

// Gérer le clic : soit "Continuer vers la signature", soit "Valider et terminer la ronde" (étape signature)
async function handleTerminerRonde() {
    console.log('🏁 [TERMINER BTN] Clic sur le bouton de finalisation');
    const terminerBtn = document.getElementById('terminerRondeBtn');
    if (isEtapeSignatureActive) {
        const canvas = document.getElementById('signatureFinRondeCanvasStep');
        if (!canvas) {
            if (terminerBtn) terminerBtn.disabled = false;
            return;
        }
        const dataUrl = canvas.toDataURL('image/png');
        if (!dataUrl || dataUrl.length < 100) {
            if (typeof showStatusMessage === 'function') showStatusMessage('Veuillez signer dans la zone ci-dessus.', 'warning');
            return;
        }
        let operatorName = '';
        try {
            const u = JSON.parse(localStorage.getItem('user') || '{}');
            operatorName = (u.prenom && u.nom) ? (u.prenom + ' ' + u.nom) : (u.email || '');
        } catch (e) {}
        const rondeIdLisible = localStorage.getItem('rondeActuelleIdLisible') || rondeId;
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const sig = { dataUrl, operatorName, date: new Date().toISOString() };
        if (!allVerifications[rondeIdLisible]) allVerifications[rondeIdLisible] = {};
        allVerifications[rondeIdLisible].__signatureFinRonde = sig;
        if (rondeId && String(rondeId) !== String(rondeIdLisible)) {
            if (!allVerifications[rondeId]) allVerifications[rondeId] = {};
            allVerifications[rondeId].__signatureFinRonde = sig;
        }
        localStorage.setItem('verifications', JSON.stringify(allVerifications));
        if (terminerBtn) {
            terminerBtn.disabled = true;
            terminerBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Finalisation en cours...';
        }
        try {
            await validerEtTerminerRonde();
        } catch (error) {
            console.error('❌ [TERMINER BTN] Erreur lors de la finalisation:', error);
            if (typeof showStatusMessage === 'function') showStatusMessage(`Erreur: ${error.message}`, 'error');
        }
        if (terminerBtn) {
            terminerBtn.disabled = false;
            terminerBtn.innerHTML = '<i class="fas fa-check"></i> Valider et terminer la ronde';
        }
        return;
    }
    goToEtapeSignature();
}

// ========================================
// FONCTION CENTRALISÉE DE PROGRESSION
// ========================================

/**
 * Fonction centralisée pour calculer la progression de la ronde
 * Utilisée partout dans l'application pour éviter les incohérences
 * @returns {Object} { percentage, totalVerifications, completedVerifications, skippedVerifications }
 */
function calculateRondeProgression() {
    try {
        console.log('[PROGRESSION CENTRALE] Calcul de la progression...');
        
        // NOUVEAU : Calculer le total directement depuis la configuration Excel
        let totalVerifications = 0;
        
        // 1. Compter TOUTES les vérifications depuis rondeStore Excel
        if (window.rondeStore && rondeStore.isReady() && rondeStore.data.excelData && rondeStore.data.excelData.verifications) {
            const excelVerifications = rondeStore.data.excelData.verifications;
            Object.keys(excelVerifications).forEach(etapeNum => {
                const etapeVerifs = excelVerifications[etapeNum];
                if (etapeVerifs) {
                    const nbVerifsEtape = Object.keys(etapeVerifs).length;
                    totalVerifications += nbVerifsEtape;
                    console.log(`[PROGRESSION CENTRALE] Étape ${etapeNum}: ${nbVerifsEtape} vérifications trouvées dans Excel`);
                }
            });
        }
        
        console.log(`[PROGRESSION CENTRALE] Total vérifications depuis Excel: ${totalVerifications}`);
        
        // 2. Compter les vérifications terminées depuis localStorage
        const rondeId = localStorage.getItem('rondeActuelleId') || localStorage.getItem('rondeActuelleIdLisible');
        let completedVerifications = 0;
        let skippedVerifications = 0;
        
        if (rondeId) {
            const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
            const rondeVerifications = allVerifications[rondeId] || {};
            
            Object.keys(rondeVerifications).forEach(etapeKey => {
                const etapeVerifications = rondeVerifications[etapeKey] || {};
                Object.values(etapeVerifications).forEach(verifData => {
                    if (verifData && verifData.status === 'completed') {
                        completedVerifications++;
                    } else if (verifData && (verifData.status === 'skipped' || verifData.status === 'Skip')) {
                        skippedVerifications++;
                    }
                });
            });
        }
        
        // 3. Calculer le pourcentage
        const totalDone = completedVerifications + skippedVerifications;
        const percentage = totalVerifications > 0 ? Math.round((totalDone / totalVerifications) * 100) : 0;
        
        const result = {
            percentage,
            totalVerifications,
            completedVerifications,
            skippedVerifications,
            totalDone
        };
        
        console.log('[PROGRESSION CENTRALE] Résultat corrigé:', result);
        return result;
        
    } catch (error) {
        console.error('[PROGRESSION CENTRALE] Erreur:', error);
        return { percentage: 0, totalVerifications: 0, completedVerifications: 0, skippedVerifications: 0, totalDone: 0 };
    }
}

/**
 * Fonction centralisée pour mettre à jour toutes les barres de progression
 * Utilise la fonction calculateRondeProgression() pour éviter les incohérences
 */
function updateAllProgressBars() {
    const progression = calculateRondeProgression();
    
    // 1. Barre de progression principale
    const progressPercentage = document.getElementById('progressPercentage');
    const progressFill = document.getElementById('progressFill');
    const progressText = document.getElementById('progressText');
    
    if (progressPercentage) {
        progressPercentage.textContent = `${progression.percentage}%`;
    }
    
    if (progressFill) {
        progressFill.style.width = `${progression.percentage}%`;
    }
    
    if (progressText) {
        progressText.textContent = `${progression.totalDone}/${progression.totalVerifications} V.`;
    }
    
    // 2. Barre de progression de vérification courante (si sur une page de vérification)
    const verificationProgressFill = document.getElementById('verificationProgressFill');
    if (verificationProgressFill && typeof etapeNumero !== 'undefined' && typeof verifNumero !== 'undefined') {
        // CORRECTION : Utiliser rondeStore.data.excelData.verifications au lieu de verificationsParEtape
        let currentStepVerifications = {};
        if (window.rondeStore && rondeStore.isReady() && rondeStore.data.excelData && rondeStore.data.excelData.verifications) {
            currentStepVerifications = rondeStore.data.excelData.verifications[etapeNumero] || {};
        }
        
        const totalCurrentVerifications = Object.keys(currentStepVerifications).length;
        
        // Lire les statuts depuis localStorage pour cette étape
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        const etapeLocalVerifications = rondeVerifications[etapeNumero] || {};
        
        const completedCurrentVerifications = Object.values(etapeLocalVerifications).filter(v => v.status === 'completed').length;
        const currentProgress = totalCurrentVerifications > 0 ? Math.round((completedCurrentVerifications / totalCurrentVerifications) * 100) : 0;
        verificationProgressFill.style.width = `${currentProgress}%`;
    }
    
    // 3. Mettre à jour le bouton "Terminer la ronde" si nécessaire
    if (typeof updateTerminerButton === 'function') {
        updateTerminerButton(progression.totalDone, progression.totalVerifications);
    }
    
    console.log('[PROGRESSION CENTRALE] Toutes les barres mises à jour');
}
