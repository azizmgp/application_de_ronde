const { ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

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
let etapesData = [];
let verificationsParEtape = {};
let verificationActuelle = null;
let cameraStream = null;
let capturedPhotoData = null;

/**
 * Nettoie l'ID de ronde en supprimant les caractÃ¨res invisibles et l'encodage
 * @param {string} id - ID de ronde potentiellement corrompu
 * @returns {string} ID nettoyÃ©
 */
function cleanRondeId(id) {
    if (!id) return id;
    
    // Convertir en string et supprimer les espaces
    let cleanId = id.toString().trim();
    
    console.log(`ðŸ§¹ [CLEAN] ID original brut: "${id}" (length: ${id.length})`);
    console.log(`ðŸ§¹ [CLEAN] Codes de caractÃ¨res:`, Array.from(id).map(c => `${c} (${c.charCodeAt(0)})`));
    
    // CORRECTION SPÃ‰CIFIQUE : Supprimer les caractÃ¨res problÃ©matiques â”¬Â½ et â”¬â•—
    // Ces caractÃ¨res ont les codes 194, 172, 189 et 194, 187, 187
    cleanId = cleanId.replace(/â”¬Â½/g, ''); // Supprimer â”¬Â½
    cleanId = cleanId.replace(/â”¬â•—/g, ''); // Supprimer â”¬â•—
    
    // Supprimer aussi les variations d'encodage UTF-8 mal interprÃ©tÃ©es
    cleanId = cleanId.replace(/\u00C2\u00AC\u00BD/g, ''); // â”¬Â½ en UTF-8
    cleanId = cleanId.replace(/\u00C2\u00BB\u00BB/g, ''); // â”¬â•— en UTF-8
    
    // Supprimer TOUS les caractÃ¨res non-ASCII (> 127)
    cleanId = cleanId.replace(/[^\x00-\x7F]/g, '');
    
    // Supprimer les caractÃ¨res de contrÃ´le (0-31 et 127)
    cleanId = cleanId.replace(/[\x00-\x1F\x7F]/g, '');
    
    // Supprimer les caractÃ¨res Unicode invisibles et de formatage
    cleanId = cleanId.replace(/[\u200B-\u200D\uFEFF\u00A0\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]/g, '');
    
    // Supprimer les guillemets et caractÃ¨res spÃ©ciaux d'encodage
    cleanId = cleanId.replace(/[""''Â«Â»â€žâ€šâ€›â€Ÿ]/g, '');
    
    // Garder SEULEMENT les lettres ASCII, chiffres et tirets
    cleanId = cleanId.replace(/[^A-Za-z0-9-]/g, '');
    
    console.log(`ðŸ§¹ [CLEAN] ID nettoyÃ©: "${cleanId}" (length: ${cleanId.length})`);
    
    // VÃ©rification finale : s'assurer que l'ID a le bon format A-XXXX
    if (cleanId && !/^[A-Z]-\d{4}$/.test(cleanId)) {
        console.warn(`âš ï¸ [CLEAN] ID nettoyÃ© ne correspond pas au format attendu: "${cleanId}"`);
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
            console.log(`ðŸ§¹ [LOCALSTORAGE] Correction de l'ID: "${originalId}" -> "${cleanedId}"`);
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

// Fonction pour rÃ©initialiser le store depuis localStorage
async function reinitialiserStoreDepuisLocalStorage() {
    console.log('[STORE] Tentative de rÃ©initialisation du store depuis localStorage...');
    
    try {
        // RÃ©cupÃ©rer les donnÃ©es de configuration
        const configRondeData = localStorage.getItem('rondeActuelleConfigData');
        const excelFromDB = localStorage.getItem('rondeActuelleExcelFromDB') === 'true';
        
        if (!configRondeData) {
            throw new Error('Aucune configuration de ronde trouvÃ©e dans localStorage');
        }

        // Initialiser le store
        if (!window.rondeStore) {
            window.rondeStore = new RondeStore();
        }

        if (excelFromDB) {
            // Si les donnÃ©es viennent de la base (parsing cÃ´tÃ© main), on peut les utiliser directement
            const parsedData = JSON.parse(configRondeData);
            window.rondeStore.loadParsedExcelData(parsedData);
            console.log('[STORE] Store rÃ©initialisÃ© avec les donnÃ©es parsÃ©es');
        } else {
            // Si c'est un fichier local, on utilise l'ancien systÃ¨me
            const excelPath = localStorage.getItem('rondeActuelleExcelPath');
            if (excelPath) {
                window.rondeStore.loadFromExcelFile(excelPath);
                console.log('[STORE] Store rÃ©initialisÃ© avec le fichier Excel');
            }
        }

        return true;
    } catch (error) {
        console.error('[STORE] Erreur lors de la rÃ©initialisation:', error);
        return false;
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    console.log('[OPTIM VERIF] Page vÃ©rification chargÃ©e - mode optimisÃ©');
    const startTime = performance.now();
    
    // RÃ©cupÃ©rer les paramÃ¨tres depuis l'URL
    const urlParams = new URLSearchParams(window.location.search);
    etapeNumero = parseInt(urlParams.get('etape')) || 1;
    verifNumero = parseInt(urlParams.get('verification')) || 0;
    const spaFromParam = urlParams.get('spa_from');
    
    console.log(`[OPTIM VERIF] VÃ©rification demandÃ©e: Ã©tape ${etapeNumero}, vÃ©rification ${verifNumero}`);
    
    // NOUVEAU : Gestion retour SPA depuis etape.html
    if (spaFromParam === 'etape') {
        console.log('ðŸ”„ [SPA CROSS] Retour depuis etape.html dÃ©tectÃ©');
        addSPACrossPageAnimationVerification();
        
        // Nettoyer l'URL
        const cleanUrl = new URL(window.location);
        cleanUrl.searchParams.delete('spa_from');
        window.history.replaceState({}, '', cleanUrl);
    }
    
    // ===== SUPPORT SPA NAVIGATION VÃ‰RIFICATIONS =====
    // GÃ©rer le bouton retour du navigateur pour navigation SPA
    window.addEventListener('popstate', (event) => {
        const urlParams = new URLSearchParams(window.location.search);
        const newEtape = parseInt(urlParams.get('etape')) || 1;
        const newVerif = parseInt(urlParams.get('verification')) || 0;
        
        console.log(`ðŸš€ [SPA VERIF] Navigation arriÃ¨re dÃ©tectÃ©e vers ${newEtape}-${newVerif}`);
        naviguerVersVerificationOptimisee(newEtape, newVerif, { fromHistory: true });
    });
    
    // RÃ©cupÃ©rer l'ID de la ronde en cours
    rondeId = cleanRondeId(localStorage.getItem('rondeActuelleId'));
    
    // OPTIMISATION : Forcer la rÃ©initialisation rapide du store AVANT le chargement
    if (!window.rondeStore || !window.rondeStore.isReady()) {
        console.log('[OPTIM VERIF] Pre-chargement du store...');
        await reinitialiserStoreDepuisLocalStorage();
    }
    
    // Charger les donnÃ©es (maintenant optimisÃ©)
    await loadVerificationData();
    
    // Initialiser les Ã©vÃ©nements
    initializeEventListeners();
    initCameraEvents();
    
    const endTime = performance.now();
    console.log(`[OPTIM VERIF] Page initialisÃ©e en ${Math.round(endTime - startTime)}ms`);

    // ... aprÃ¨s le DOMContentLoaded ...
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
      // CORRECTION : Utiliser l'ID lisible (A-0001) au lieu de l'ID numÃ©rique
      let rondeId = localStorage.getItem('rondeActuelleIdLisible') || localStorage.getItem('rondeActuelleId') || '';
      if (rondeId) {
        typeRondeLabel.textContent = typeRonde ? `${typeRonde} #${rondeId}` : `#${rondeId}`;
      } else {
      typeRondeLabel.textContent = typeRonde || '';
      }
    }
});

// Fonction pour initialiser les Ã©couteurs d'Ã©vÃ©nements
function initializeEventListeners() {
    // Boutons de navigation
    const prevVerifBtn = document.getElementById('prevVerifBtn');
    if (prevVerifBtn) {
        prevVerifBtn.addEventListener('click', async () => {
            // IMPORTANT : Collecter les données AVANT de sauvegarder
            console.log('📝 [NAV PREV] Collecte des données avant navigation...');
            collecterDonneesFormulaire();
            
            // Sauvegarde l'Ã©tat actuel sans forcer un statut particulier
                await sauvegarderVerification();
            allerVerificationPrecedente();
        });
    }

    const nextVerifBtn = document.getElementById('nextVerifBtn');
    if (nextVerifBtn) {
        nextVerifBtn.addEventListener('click', async () => {
            // IMPORTANT : Collecter les données AVANT de valider
            console.log('📝 [NAV NEXT] Collecte des données avant validation...');
            collecterDonneesFormulaire();
            
            if (validerVerificationComplete()) {
                // OPTIMISATION : Feedback pour le bouton suivant aussi
                nextVerifBtn.disabled = true;
                const originalText = nextVerifBtn.innerHTML;
                nextVerifBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Navigation...';
                
                setTimeout(() => {
                    nextVerifBtn.disabled = false;
                    nextVerifBtn.innerHTML = originalText;
                }, 2000);
                
                verificationActuelle.status = 'completed';
                await sauvegarderVerification();
            allerVerificationSuivante();
            }
            // sinon, le message d'erreur est dÃ©jÃ  affichÃ© par la validation
        });
    }

    const saveVerificationBtn = document.getElementById('saveVerificationBtn');
    if (saveVerificationBtn) {
        saveVerificationBtn.addEventListener('click', async () => {
            if (validerVerificationComplete()) {
                // OPTIMISATION : Feedback visuel immÃ©diat pour "Terminer la ronde"
                if (saveVerificationBtn.innerHTML.includes('Terminer la ronde')) {
                    console.log('ðŸš€ [OPTIM] Finalisation de ronde dÃ©tectÃ©e - feedback immÃ©diat');
                    
                    // Feedback visuel instantanÃ©
                    saveVerificationBtn.disabled = true;
                    saveVerificationBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Finalisation...';
                    saveVerificationBtn.style.backgroundColor = '#f39c12';
                    
                    showStatusMessage('Finalisation de la ronde en cours...', 'info');
                }
                
                verificationActuelle.status = 'completed';
        await sauvegarderVerification();
        allerVerificationSuivante();
            }
             // sinon, le message d'erreur est dÃ©jÃ  affichÃ© par la validation
        });
    }

    const statusSkipBtn = document.getElementById('statusSkip');
    if (statusSkipBtn) {
        statusSkipBtn.addEventListener('click', () => {
        const observationText = document.getElementById('observationText')?.value;
            if (!observationText || observationText.trim() === '') {
                showStatusMessage("Veuillez saisir une raison dans les observations avant de passer cette vÃ©rification.", "warning");
            return;
        }
            skipVerification(); // Met Ã  jour le statut et sauvegarde
            allerVerificationSuivante(); // Navigue
    });
    }

    // Boutons de retour
    const backToEtapeBtn = document.getElementById('backToEtapeBtn');
    if (backToEtapeBtn) {
        backToEtapeBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            console.log('ðŸ”„ [SPA CROSS] Navigation verification â†’ etape demandÃ©e');
            
            // Confirmation avant de naviguer
            const confirmation = confirm(
                "Voulez-vous retourner Ã  l'Ã©tape ?\n\n" +
                "âœ… Votre progression sera automatiquement sauvegardÃ©e\n" +
                "ðŸ”„ Vous pourrez reprendre cette ronde depuis la page Historique\n" +
                "ðŸ“Š Progression actuelle : " + calculateProgression(etapesData, verificationsParEtape) + "%"
            );
            
            if (confirmation) {
                console.log('ðŸ"„ [AUTO-SAVE] Sauvegarde avant retour Ã  l\'Ã©tape...');
                
                // IMPORTANT : Collecter les données du formulaire AVANT de sauvegarder
                console.log('📝 [AUTO-SAVE] Collecte des données du formulaire...');
                collecterDonneesFormulaire();
                console.log('📝 [AUTO-SAVE] Données collectées:', verificationActuelle.dynamicAnswers);
                
                // Sauvegarde immÃ©diate avant navigation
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
            console.log('ðŸ”„ [SPA CROSS] Navigation arriÃ¨re verification â†’ etape');
            
            // Confirmation avant de naviguer
            const confirmation = confirm(
                "Voulez-vous retourner Ã  l'Ã©tape ?\n\n" +
                "âœ… Votre progression sera automatiquement sauvegardÃ©e\n" +
                "ðŸ”„ Vous pourrez reprendre cette ronde depuis la page Historique\n" +
                "ðŸ“Š Progression actuelle : " + calculateProgression(etapesData, verificationsParEtape) + "%"
            );
            
            if (confirmation) {
                console.log('ðŸ"„ [AUTO-SAVE] Sauvegarde avant retour Ã  l\'Ã©tape...');
                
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
                "ÃŠtes-vous sÃ»r de vouloir quitter cette ronde ?\n\n" +
                "âœ… Votre progression sera automatiquement sauvegardÃ©e\n" +
                "ðŸ”„ Vous pourrez reprendre cette ronde depuis la page Historique\n" +
                "ðŸ“Š Progression actuelle : " + calculateProgression(etapesData, verificationsParEtape) + "%"
            );
            
            if (confirmation) {
                console.log('ðŸ”„ [AUTO-SAVE] Sauvegarde avant retour Ã  l\'accueil...');
                
                // Sauvegarde de la vÃ©rification actuelle
                await sauvegarderVerification();
                
                // Sauvegarde automatique de la ronde en cours
                await sauvegarderRondeEnCours();
                
                // Message de confirmation
                showStatusMessage('Progression sauvegardÃ©e ! Vous pouvez reprendre cette ronde depuis l\'Historique.', 'success');
                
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

    // Initialiser les Ã©vÃ©nements des formulaires
    initializeFormEvents();
    
    // NOUVEAU : Initialiser le bouton de finalisation
    initializeTerminerButton();
}

// Fonction pour initialiser les Ã©vÃ©nements des formulaires
function initializeFormEvents() {
    // Ã‰quipements - radio buttons
    document.querySelectorAll('input[name="silos"], input[name="containers"], input[name="sqp"], input[name="ground"]').forEach(input => {
        input.addEventListener('change', (e) => {
            if (!verificationActuelle.equipmentStates) verificationActuelle.equipmentStates = {};
            verificationActuelle.equipmentStates[e.target.name] = e.target.value;
            console.log('Ã‰tat Ã©quipement mis Ã  jour:', verificationActuelle.equipmentStates);
        });
    });

    // Mesures - inputs numÃ©riques
    document.querySelectorAll('#silo1-level, #pressure-level, #temp-level, #humidity-level').forEach(input => {
        input.addEventListener('input', (e) => {
            if (!verificationActuelle.measurements) verificationActuelle.measurements = {};
            verificationActuelle.measurements[e.target.id.replace('-level', '')] = parseFloat(e.target.value) || 0;
            console.log('Mesures mises Ã  jour:', verificationActuelle.measurements);
        });
        // Ajout : afficher l'heure de saisie sous le champ, aprÃ¨s l'unitÃ©
        input.addEventListener('blur', (e) => {
            let heure = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            let heureId = e.target.id + '-heure';
            // Chercher le span.level-unit juste aprÃ¨s l'input
            let parent = e.target.parentNode;
            let unitSpan = parent.querySelector('.level-unit');
            let heureElem = document.getElementById(heureId);
            if (!heureElem) {
                heureElem = document.createElement('div');
                heureElem.id = heureId;
                heureElem.style.fontSize = '11px';
                heureElem.style.color = '#888';
                heureElem.style.marginTop = '2px';
                // On l'ajoute aprÃ¨s le span.level-unit
                if (unitSpan && unitSpan.nextSibling) {
                    parent.insertBefore(heureElem, unitSpan.nextSibling);
                } else if (unitSpan) {
                    parent.appendChild(heureElem);
                }
            }
            heureElem.textContent = 'ðŸ•’ ' + heure;
        });
    });

    // Fonctionnement - radio buttons
    document.querySelectorAll('input[name="functionality"]').forEach(input => {
        input.addEventListener('change', (e) => {
            verificationActuelle.fonctionnement = e.target.value;
            console.log('Fonctionnement mis Ã  jour:', verificationActuelle.fonctionnement);
        });
    });

    // VÃ©rifications supplÃ©mentaires - checkboxes
    document.querySelectorAll('#check-1, #check-2, #check-3').forEach(input => {
        input.addEventListener('change', (e) => {
            if (!verificationActuelle.additionalChecks) verificationActuelle.additionalChecks = {};
            verificationActuelle.additionalChecks[e.target.id] = e.target.checked;
            console.log('VÃ©rifications supplÃ©mentaires mises Ã  jour:', verificationActuelle.additionalChecks);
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

// Nouvelle fonction pour charger les donnÃ©es depuis le store centralisÃ©
async function loadVerificationData() {
    try {
        // NOUVEAU : Gestion de la reprise d'une ronde
        const urlParams = new URLSearchParams(window.location.search);
        const isReprise = urlParams.get('reprise') === 'true';
        
        if (isReprise) {
            console.log('ðŸ”„ [REPRISE] Mode reprise dÃ©tectÃ©');
            await gererRepriseRonde();
        }
        
        // NOUVEAU : Utiliser le store centralisÃ© avec fallback
        let rondeStore = window.rondeStore;
        
        // Si le store n'est pas initialisÃ©, tenter une rÃ©initialisation
        if (!rondeStore || !rondeStore.isReady()) {
            console.log('[STORE] Store non initialisÃ©, tentative de rÃ©initialisation...');
            
            // Utiliser le debugger pour une rÃ©initialisation robuste
            if (window.etapeDebugger) {
                console.log('[STORE] Utilisation du debugger pour rÃ©initialisation...');
                const reinitOk = await window.etapeDebugger.forcerReinitialisation();
                
                if (reinitOk) {
                    rondeStore = window.rondeStore;
                    console.log('[STORE] âœ… RÃ©initialisation rÃ©ussie via debugger');
                } else {
                    console.log('[STORE] âŒ RÃ©initialisation Ã©chouÃ©e, fallback Excel');
                    await loadVerificationDataFromExcel();
                    return;
                }
            } else {
                // MÃ©thode de rÃ©initialisation classique si debugger non disponible
                const reinitOk = await reinitialiserStoreDepuisLocalStorage();
                
                if (!reinitOk) {
                    console.log('[STORE] RÃ©initialisation Ã©chouÃ©e, utilisation du fallback Excel');
                    await loadVerificationDataFromExcel();
                    return;
                }
                
                rondeStore = window.rondeStore;
            }
        }

        // RÃ©cupÃ©rer les donnÃ©es depuis le store
        etapesData = rondeStore.getEtapes();
        verificationsParEtape = rondeStore.getVerifications ? rondeStore.getVerifications() : rondeStore.data.excelData.verifications;

        console.log(`[STORE] DonnÃ©es de vÃ©rification chargÃ©es depuis le store`);
        console.log(`[STORE DEBUG] Ã‰tapes trouvÃ©es:`, etapesData);
        console.log(`[STORE DEBUG] VÃ©rifications trouvÃ©es:`, Object.keys(verificationsParEtape || {}));

        if (!etapesData || etapesData.length === 0) {
            console.error(`[STORE] ERREUR: Aucune Ã©tape trouvÃ©e. Store prÃªt: ${rondeStore.isReady()}`);
            console.error(`[STORE] Contenu du store:`, rondeStore.data);
            throw new Error("Aucune Ã©tape dÃ©finie dans la configuration.");
        }

        // VÃ©rification supplÃ©mentaire: s'assurer que l'Ã©tape demandÃ©e existe
        const etapeExiste = etapesData.some(e => e.numero === etapeNumero);
        if (!etapeExiste) {
            console.error(`[STORE] ERREUR: Ã‰tape ${etapeNumero} non trouvÃ©e dans:`, etapesData.map(e => `${e.numero}: ${e.titre}`));
            throw new Error(`L'Ã©tape ${etapeNumero} n'existe pas. Ã‰tapes disponibles: ${etapesData.map(e => e.numero).join(', ')}`);
        }

        // DÃ©finir la vÃ©rification actuelle basÃ©e sur verifNumero de l'URL
        const etapeVerifs = verificationsParEtape[etapeNumero];
        // Ajuster l'indexation : URL utilise 0,1,2... mais les donnÃ©es utilisent 1,2,3...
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
            dynamicAnswers: {} // Pour les rÃ©ponses aux questions dynamiques
        };

        // Charger les donnÃ©es sauvegardÃ©es
        chargerDonneesSauvegardees();
        
        // Mettre Ã  jour l'interface
        updateUI();

    } catch (error) {
        console.error('Erreur lors du chargement des donnÃ©es:', error);
        afficherErreur(error.message);
    }
}

// NOUVELLE FONCTION : GÃ©rer la reprise d'une ronde
async function gererRepriseRonde() {
    try {
        console.log('ðŸ”„ [REPRISE] DÃ©but de la gestion de la reprise');
        
        // RÃ©cupÃ©rer les donnÃ©es de reprise depuis le localStorage
        const repriseData = localStorage.getItem('reprise_ronde_data');
        if (!repriseData) {
            console.warn('âš ï¸ [REPRISE] Aucune donnÃ©e de reprise trouvÃ©e');
            return;
        }
        
        const donneesReprise = JSON.parse(repriseData);
        console.log('ðŸ“‹ [REPRISE] DonnÃ©es de reprise rÃ©cupÃ©rÃ©es:', donneesReprise);
        
        // Mettre Ã  jour l'ID de ronde actuel
        if (donneesReprise.rondeId) {
            localStorage.setItem('rondeActuelleId', donneesReprise.rondeId);
            localStorage.setItem('rondeActuelleIdLisible', donneesReprise.rondeId);
            window.rondeId = donneesReprise.rondeId;
            console.log('ðŸ”„ [REPRISE] ID de ronde mis Ã  jour:', donneesReprise.rondeId);
        }
        
        // Mettre Ã  jour le type de ronde
        if (donneesReprise.typeNom) {
            localStorage.setItem('rondeActuelleType', JSON.stringify({
                id: donneesReprise.typeId,
                nom: donneesReprise.typeNom
            }));
            localStorage.setItem('rondeActuelleTypeId', donneesReprise.typeId);
            console.log('ðŸ”„ [REPRISE] Type de ronde mis Ã  jour:', donneesReprise.typeNom);
        }
        
        // Mettre Ã  jour les paramÃ¨tres de navigation
        if (donneesReprise.derniereEtape) {
            etapeNumero = donneesReprise.derniereEtape;
            console.log('ðŸ”„ [REPRISE] Ã‰tape mise Ã  jour:', etapeNumero);
        }
        
        if (donneesReprise.derniereVerification !== undefined) {
            verifNumero = donneesReprise.derniereVerification;
            console.log('ðŸ”„ [REPRISE] VÃ©rification mise Ã  jour:', verifNumero);
        }
        
        // Mettre Ã  jour l'URL pour reflÃ©ter la position de reprise
        const url = new URL(window.location);
        url.searchParams.set('etape', etapeNumero);
        url.searchParams.set('verification', verifNumero);
        url.searchParams.delete('reprise'); // Nettoyer le paramÃ¨tre de reprise
        window.history.replaceState({}, '', url);
        
        // NOUVEAU : Restaurer les vÃ©rifications sauvegardÃ©es
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[donneesReprise.rondeId] || {};
        
        if (Object.keys(rondeVerifications).length > 0) {
            console.log('ðŸ”„ [REPRISE] Restauration des vÃ©rifications sauvegardÃ©es:', {
                nombreEtapes: Object.keys(rondeVerifications).length,
                totalVerifications: Object.values(rondeVerifications).reduce((total, etape) => 
                    total + Object.keys(etape).length, 0
                )
            });
            
            // Les vÃ©rifications seront restaurÃ©es automatiquement par la fonction chargerDonneesSauvegardees()
            // qui est appelÃ©e aprÃ¨s le chargement des donnÃ©es Excel
        } else {
            console.log('â„¹ï¸ [REPRISE] Aucune vÃ©rification sauvegardÃ©e Ã  restaurer');
        }
        
        // Afficher un message de reprise
        showStatusMessage(`Reprise de la ronde ${donneesReprise.rondeId} (${donneesReprise.progression}% terminÃ©e)`, 'info');
        
        // Nettoyer les donnÃ©es de reprise
        localStorage.removeItem('reprise_ronde_data');
        
        console.log('âœ… [REPRISE] Reprise configurÃ©e avec succÃ¨s');
        
        // NOUVEAU : Forcer la mise Ã  jour de l'interface aprÃ¨s reprise
        // Attendre que les donnÃ©es soient chargÃ©es puis mettre Ã  jour
        setTimeout(() => {
            console.log('ðŸ”„ [REPRISE] Mise Ã  jour forcÃ©e de l\'interface aprÃ¨s reprise');
            
            // S'assurer que les donnÃ©es sont bien chargÃ©es
            if (etapesData && etapesData.length > 0) {
                // Mettre Ã  jour la sidebar avec les vraies donnÃ©es
                updateSidebar();
                
                // Mettre Ã  jour la progression globale
                updateGlobalProgressBar();
                
                // Mettre Ã  jour les indicateurs de progression
                updateProgressIndicators();
                
                console.log('âœ… [REPRISE] Interface mise Ã  jour avec succÃ¨s');
            } else {
                console.warn('âš ï¸ [REPRISE] DonnÃ©es d\'Ã©tapes non disponibles pour mise Ã  jour');
            }
        }, 500); // DÃ©lai pour s'assurer que tout est chargÃ©
        
    } catch (error) {
        console.error('âŒ [REPRISE] Erreur lors de la gestion de la reprise:', error);
        showStatusMessage('Erreur lors de la reprise de la ronde', 'error');
    }
}

// Fonction pour charger les donnÃ©es depuis Excel (OBSOLÃˆTE, conservÃ©e pour rÃ©fÃ©rence si besoin)
async function loadVerificationDataFromExcel() {
    try {
        let workbook;
        
        // VÃ©rifier si on utilise le fichier Excel depuis la base
        const fromDB = localStorage.getItem('rondeActuelleExcelFromDB') === 'true';
        
        if (fromDB) {
            // Charger depuis le buffer stockÃ© dans le localStorage
            const excelBuffer = localStorage.getItem('rondeActuelleExcelBuffer');
            if (!excelBuffer) {
                throw new Error('Buffer Excel manquant pour cette ronde');
            }
            
            // Convertir le buffer base64 en ArrayBuffer pour XLSX
            const buffer = Buffer.from(excelBuffer, 'base64');
            console.log('Chargement du fichier Excel depuis le buffer en mÃ©moire (verification.js)');
            
            // Lire les donnÃ©es Excel depuis le buffer
            workbook = XLSX.read(buffer, {type: 'buffer'});
        } else {
            // MÃ©thode originale : lire depuis le fichier sur disque
            const excelPath = localStorage.getItem('rondeActuelleExcelPath');
            if (!excelPath || !fs.existsSync(excelPath)) {
                throw new Error('Fichier Excel non trouvÃ©. Veuillez sÃ©lectionner un type de ronde valide.');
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
        
        // Charger les Ã©tapes
        const etapesSheet = findSheet(workbook, 'Etapes');
        const rawEtapes = XLSX.utils.sheet_to_json(etapesSheet, { defval: "" });
        console.log('[DEBUG EXCEL] Contenu brut de la feuille Etapes:', rawEtapes);
        // Formater les Ã©tapes (mapping tolÃ©rant)
        etapesData = rawEtapes
            .map((etape, idx) => {
                // Tolérance sur les noms de colonnes
                const numero = etape.numero || etape.Numero || etape['Numero'] || etape['numero'] || etape['NUMERO'];
                const titre = etape.titre || etape.Titre || etape['Titre'] || etape['titre'] || etape['TITRE'];
                return {
                    ...etape,
                    numero: Number(numero),
                    titre: titre
                };
            })
            .filter(etape => etape.numero && etape.titre);
        console.log(`${etapesData.length} Ã©tapes chargÃ©es (aprÃ¨s mapping):`, etapesData);
        
        const verificationsSheet = findSheet(workbook, 'Verifications');
        // Charger les vÃ©rifications si la feuille existe
        if (verificationsSheet) {
            let rawVerifications = XLSX.utils.sheet_to_json(verificationsSheet, { defval: "" });
            
            // Regrouper par (etape_numero, verification_numero)
            verificationsParEtape = {};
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

                // DÃ©terminer le type de question avec une prioritÃ©
                let type, options;
                if (verif.mesure) {
                    type = 'mesure';
                    // Détecter si plusieurs unités sont proposées (séparées par point-virgule)
                    const uniteStr = verif.unite || '';
                    const unites = uniteStr.includes(';') 
                        ? uniteStr.split(';').map(u => u.trim()).filter(u => u.length > 0)
                        : (uniteStr ? [uniteStr] : []);
                    options = { 
                        unite: uniteStr,
                        unites: unites,
                        multipleUnites: unites.length > 1
                    };
                } else if (verif.commentaire) {
                    type = 'commentaire';
                    options = {};
                } else if (verif.choix) {
                    type = 'choix';
                    options = { choix: verif.choix.split(';').map(c => c.trim()) };
                } else {
                    // Si aucun type n'est dÃ©tectÃ©, on passe Ã  la ligne suivante
                    return;
                }

                const question = {
                    numero: verif.question_numero,
                    titre: verif.titre,
                    type: type,
                    options: options,
                    valeur: null, // pour stocker la rÃ©ponse
                    key_column: verif.key_column || verif.Key_column || null // Support pour la colonne de mapping
                };

                verificationsParEtape[etapeNum][verifNum].questionsList.push(question);
            });

            console.log("VÃ©rifications chargÃ©es:", verificationsParEtape);
        } else {
            console.warn("Feuille 'Verifications' non trouvÃ©e. Aucune vÃ©rification ne sera chargÃ©e.");
        }
        
        // VÃ©rifier si l'Ã©tape demandÃ©e existe
        if (etapeNumero > etapesData.length || etapeNumero < 1 || !etapesData.some(e => e.numero === etapeNumero)) {
            console.error(`Tentative d'accÃ¨s Ã  l'Ã©tape ${etapeNumero} qui n'existe pas. Total Ã©tapes: ${etapesData.length}`);
            throw new Error(`L'Ã©tape ${etapeNumero} n'existe pas.`);
        }
        
        // Initialiser la vÃ©rification actuelle avec une structure standard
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
        
        // Charger les donnÃ©es sauvegardÃ©es
        chargerDonneesSauvegardees();
        
        // Mettre Ã  jour l'interface
        updateUI();
        
    } catch (error) {
        console.error('Erreur lors du chargement des donnÃ©es:', error);
        afficherErreur(error.message);
    }
}

// Fonction pour charger les donnÃ©es sauvegardÃ©es (CORRIGÃ‰E)
function chargerDonneesSauvegardees() {
    try {
        // NOUVELLE STRUCTURE : RÃ©cupÃ©rer depuis la structure globale unifiÃ©e
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const savedData = allVerifications[rondeId]?.[etapeNumero]?.[verifNumero];
        
        console.log(`%c🔄 [CHARGEMENT] ========================================`, 'color: blue; font-weight: bold;');
        console.log(`🔄 [CHARGEMENT] Recherche: ronde=${rondeId}, etape=${etapeNumero}, verif=${verifNumero}`);
        console.log(`🔄 [CHARGEMENT] allVerifications dans localStorage:`, allVerifications);
        console.log(`🔄 [CHARGEMENT] savedData trouvée:`, savedData);
        console.log(`ðŸ"„ [CHARGEMENT] Recherche vÃ©rification ${rondeId}-${etapeNumero}-${verifNumero}:`, savedData);
        
    if (savedData) {
            // Fusionner les donnÃ©es sauvegardÃ©es avec les donnÃ©es actuelles (ou les crÃ©er si inexistantes)
            if (!verificationActuelle) {
                verificationActuelle = savedData;
            } else {
            verificationActuelle = { ...verificationActuelle, ...savedData };
            }
            
                         console.log('âœ… [CHARGEMENT] DonnÃ©es restaurÃ©es:', {
                equipmentStates: verificationActuelle.equipmentStates,
                measurements: verificationActuelle.measurements,
                fonctionnement: verificationActuelle.fonctionnement,
                observations: verificationActuelle.observations,
                photos: verificationActuelle.photos?.length || 0,
                photosDetails: verificationActuelle.photos,
                dynamicAnswers: Object.keys(verificationActuelle.dynamicAnswers || {}).length
            });
            
            return true; // DonnÃ©es trouvÃ©es et chargÃ©es
        } else {
            console.log('â„¹ï¸ [CHARGEMENT] Aucune donnÃ©e sauvegardÃ©e trouvÃ©e - nouvelle vÃ©rification');
            return false; // Pas de donnÃ©es sauvegardÃ©es
        }
        
    } catch (error) {
        console.error('ðŸš¨ [CHARGEMENT] Erreur lors du chargement des donnÃ©es:', error);
        
        // FALLBACK : Essayer l'ancienne structure (migration)
        try {
            const verifKey = `verification-${rondeId}-${etapeNumero}-${verifNumero}`;
            const oldSavedData = localStorage.getItem(verifKey);
            
            if (oldSavedData) {
                console.log('ðŸ”„ [MIGRATION] RÃ©cupÃ©ration depuis ancienne structure');
                const data = JSON.parse(oldSavedData);
            verificationActuelle = { ...verificationActuelle, ...data };
                
                // Migrer vers nouvelle structure
                let allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
                if (!allVerifications[rondeId]) allVerifications[rondeId] = {};
                if (!allVerifications[rondeId][etapeNumero]) allVerifications[rondeId][etapeNumero] = {};
                allVerifications[rondeId][etapeNumero][verifNumero] = data;
                localStorage.setItem('verifications', JSON.stringify(allVerifications));
                
                // Supprimer ancienne clÃ©
                localStorage.removeItem(verifKey);
                
                console.log('âœ… [MIGRATION] DonnÃ©es migrÃ©es avec succÃ¨s');
                return true;
            }
        } catch (migrationError) {
            console.error('ðŸš¨ [MIGRATION] Erreur migration:', migrationError);
        }
        
        return false;
    }
}

// Fonction pour mettre Ã  jour l'interface
function updateUI() {
    // Mettre Ã  jour les titres
    const verificationTitle = document.getElementById('verificationTitle');
    if (verificationTitle) {
        verificationTitle.textContent = `VÃ©rification ${verifNumero + 1}`;
    }
    
    const etapeIndicator = document.getElementById('etapeIndicator');
    if (etapeIndicator) {
        etapeIndicator.textContent = `Ã‰tape ${etapeNumero}/${etapesData.length}`;
    }
    
    // Log pour dÃ©boguer la dÃ©tection de derniÃ¨re vÃ©rification
    if (etapesData.length > 0) {
        const lastEtapeNum = etapesData[etapesData.length - 1].numero;
        const hasExcelVerifs = verificationsParEtape[lastEtapeNum] && Object.keys(verificationsParEtape[lastEtapeNum]).length > 0;
        console.log(`ðŸ” Ã‰tat dÃ©tection derniÃ¨re vÃ©rification:`, {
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
            console.log(`ðŸ“‹ VÃ©rifications Excel dÃ©tectÃ©es pour Ã©tape ${lastEtapeNum}:`, lastVerifNums, `-> derniÃ¨re: ${lastVerifNum}`);
        } else {
            console.log(`âš™ï¸ Utilisation logique par dÃ©faut (5 vÃ©rifications par Ã©tape)`);
        }
    }
    
    // Mettre Ã  jour la progression
    updateProgressIndicators();
    
    // Mettre Ã  jour la barre latÃ©rale
    updateSidebar();
    
    // Mettre Ã  jour la barre de progression globale
    updateGlobalProgressBar();
    
    // ðŸ”„ SÃ‰QUENCE DE RESTAURATION CORRIGÃ‰E
    
    // 1. GÃ©nÃ©rer le contenu dynamique d'abord (crÃ©e les Ã©lÃ©ments DOM)
    const dynamicGenerated = genererContenuVerificationDynamique();
    
    // 2. Restaurer les valeurs dans les Ã©lÃ©ments crÃ©Ã©s
    if (!dynamicGenerated) {
        // Interface statique classique
        restaurerValeursInterface();
    } else {
        // Interface dynamique
        restaurerReponsesDynamiques();
    }
    
    // 3. TOUJOURS restaurer les observations (Ã©lÃ©ment commun)
    setTimeout(() => {
    const observationText = document.getElementById('observationText');
        if (observationText && verificationActuelle.observations) {
            observationText.value = verificationActuelle.observations;
            console.log('ðŸ”„ [RESTAURATION] Observation restaurÃ©e:', verificationActuelle.observations);
        }
    }, 50); // Petit dÃ©lai pour s'assurer que le DOM est crÃ©Ã©
    
    // 4. TOUJOURS restaurer les photos (si elles existent)
    setTimeout(async () => {
        if (verificationActuelle.photos && verificationActuelle.photos.length > 0) {
            console.log('ðŸ”„ [RESTAURATION] Restauration des photos:', verificationActuelle.photos.length);
            await afficherMiniaturePhoto();
        }
    }, 100); // DÃ©lai plus long pour les photos
    
    // 5. TOUJOURS initialiser les Ã©tats visuels des questions aprÃ¨s restauration
    setTimeout(() => {
        initializeQuestionStates();
        updateQuestionCounter();
        console.log('âœ… [RESTAURATION] Ã‰tats visuels des questions initialisÃ©s');
    }, 150); // DÃ©lai pour s'assurer que tout est restaurÃ©
    
    // Mettre Ã  jour les boutons de navigation
    updateNavigationButtons();
}

/**
 * Calcule la progression globale de la ronde (en %)
 * Prend en compte toutes les vÃ©rifications de toutes les Ã©tapes
 * completed ou skipped = fait
 * Ã€ harmoniser avec etape.js et rapport_ronde.js
 */
function calculateProgression(etapesData, verificationsParEtape) {
    let totalVerifs = 0;
    let completedVerifs = 0;
    
    // RÃ©cupÃ©rer les vraies donnÃ©es depuis localStorage
    try {
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        
        etapesData.forEach(etape => {
            // Utiliser les donnÃ©es du localStorage en prioritÃ©
            const etapeVerifsLocalStorage = rondeVerifications[etape.numero] || {};
            const etapeVerifs = Object.keys(etapeVerifsLocalStorage).length > 0 ? etapeVerifsLocalStorage : (verificationsParEtape[etape.numero] || {});
            
            totalVerifs += Object.keys(etapeVerifs).length;
            completedVerifs += Object.values(etapeVerifs).filter(v => 
                v.status === 'completed' || v.status === 'skipped' || v.status === 'Skip'
            ).length;
        });
        
        console.log(`[PROGRESSION] Calcul: ${completedVerifs}/${totalVerifs} = ${totalVerifs > 0 ? Math.round((completedVerifs / totalVerifs) * 100) : 0}%`);
        
    } catch (error) {
        console.error('[PROGRESSION] Erreur lecture localStorage, fallback sur verificationsParEtape:', error);
        
        // Fallback sur l'ancienne mÃ©thode
        etapesData.forEach(etape => {
            const etapeVerifs = verificationsParEtape[etape.numero] || {};
            totalVerifs += Object.keys(etapeVerifs).length;
            completedVerifs += Object.values(etapeVerifs).filter(v => 
                v.status === 'completed' || v.status === 'skipped' || v.status === 'Skip'
            ).length;
        });
    }
    
    return totalVerifs > 0 ? Math.round((completedVerifs / totalVerifs) * 100) : 0;
}

// Fonction pour mettre Ã  jour les indicateurs de progression
function updateProgressIndicators() {
    // Progression de la vÃ©rification courante (inchangÃ©)
    const currentStepVerifications = verificationsParEtape[etapeNumero] || {};
    const totalVerifications = Object.keys(currentStepVerifications).length;
    const completedVerifications = Object.values(currentStepVerifications).filter(v => v.status === 'completed').length;
    const verifProgress = totalVerifications > 0 ? Math.round((completedVerifications / totalVerifications) * 100) : 0;
    const verificationProgressFill = document.getElementById('verificationProgressFill');
    if (verificationProgressFill) {
        verificationProgressFill.style.width = `${verifProgress}%`;
    }
    
    // Mettre Ã  jour la barre de progression globale
    updateGlobalProgressBar();
}

// Fonction pour mettre Ã  jour la barre latÃ©rale
function updateSidebar() {
    console.log('[SIDEBAR] Mise Ã  jour de la sidebar...');
    
    // Utiliser la vraie structure HTML de verification.html
    const stepsList = document.querySelector('.steps-list');

    if (!stepsList) {
        console.error('Element .steps-list not found in verification.html');
        return;
    }
    
    // DEBUG : Afficher les donnÃ©es actuelles
    try {
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        console.log('[DEBUG SIDEBAR] DonnÃ©es localStorage actuelles:', rondeVerifications);
    } catch (error) {
        console.error('[DEBUG SIDEBAR] Erreur lecture localStorage:', error);
    }

    // DEBUG : Afficher le contenu de etapesData
    console.log('[DEBUG VERIF] etapesData =', etapesData);
    // Si jamais etapesData ne contient qu'une seule Ã©tape ou est vide, recharge depuis le store si possible
    if (!etapesData || etapesData.length < 2) {
        if (window.rondeStore && typeof window.rondeStore.getEtapes === 'function' && window.rondeStore.isReady && window.rondeStore.isReady()) {
            etapesData = window.rondeStore.getEtapes();
            console.log('[DEBUG VERIF] etapesData rechargÃ© depuis store =', etapesData);
        } else {
            console.error('[ERREUR VERIF] Impossible de recharger les Ã©tapes : le store n\'est pas prÃªt ou absent.');
            const stepsList = document.querySelector('.steps-list');
            if (stepsList) {
                stepsList.innerHTML = '<div style="color:red;padding:12px;">Erreur : Ã©tapes non disponibles. Veuillez relancer la ronde.</div>';
            }
        }
    }

    // CrÃ©er la liste de toutes les Ã©tapes
    stepsList.innerHTML = '';
    
    // Ajouter l'Ã©tape 0 (Plan gÃ©nÃ©ral) au dÃ©but
    const planGeneralCard = document.createElement('div');
    planGeneralCard.className = 'step-item completed';
    planGeneralCard.style.cursor = 'pointer';
    planGeneralCard.style.marginBottom = '4px';
    planGeneralCard.innerHTML = `
        <div class="step-status-dot"></div>
        <div class="step-card-header" style="display:flex;align-items:center;justify-content:space-between;width:100%;">
            <div class="step-info" style="display:flex;align-items:center;gap:12px;flex:1;">
                <span class="step-number">0</span>
                <div class="step-title" style="flex:1;">
                    <div style="color:#1e40af;font-weight:600;">Plan gÃ©nÃ©ral</div>
                    <div style="color:#6b7280;font-size:11px;">Vue d'ensemble</div>
                </div>
            </div>
            <div class="step-meta" style="display:flex;align-items:center;gap:8px;margin-left:auto;">
            </div>
        </div>
    `;
    planGeneralCard.addEventListener('click', () => {
        // Navigation vers la page Ã©tape avec l'Ã©tape 0
        window.location.href = 'etape.html?etape=0';
    });
    stepsList.appendChild(planGeneralCard);
    
    // Ajouter les autres Ã©tapes
    etapesData.forEach(etape => {
        const etapeVerifs = verificationsParEtape[etape.numero] || {};
        const nbVerifs = Object.keys(etapeVerifs).length;
        
        // LIRE LES DONNÃ‰ES SAUVEGARDÃ‰ES DANS LE LOCALSTORAGE
        let nbDone = 0;
        let nbSkipped = 0;
        
        if (nbVerifs > 0) {
            // Lire les statuts depuis le localStorage
            try {
                const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
                const rondeVerifications = allVerifications[rondeId] || {};
                const etapeVerifications = rondeVerifications[etape.numero] || {};
                
                // Compter les vÃ©rifications terminÃ©es et sautÃ©es
                Object.values(etapeVerifications).forEach(verif => {
                    if (verif.status === 'completed') {
                        nbDone++;
                    } else if (verif.status === 'skipped' || verif.status === 'Skip') {
                        nbSkipped++;
                    }
                });
                
                console.log(`[DEBUG SIDEBAR] Ã‰tape ${etape.numero}: DonnÃ©es localStorage - nbDone=${nbDone}, nbSkipped=${nbSkipped}`);
            } catch (error) {
                console.error(`[DEBUG SIDEBAR] Erreur lecture localStorage pour Ã©tape ${etape.numero}:`, error);
            }
        }
        
        const isCurrent = etape.numero === etapeNumero;
        
        // DEBUG : Afficher les dÃ©tails pour chaque Ã©tape
        console.log(`[DEBUG SIDEBAR] Ã‰tape ${etape.numero}: nbVerifs=${nbVerifs}, nbDone=${nbDone}, nbSkipped=${nbSkipped}, verifs=`, etapeVerifs);
        console.log(`[DEBUG SIDEBAR] Ã‰tape ${etape.numero}: etapeNumero=${etapeNumero}, isCurrent=${isCurrent}`);
        
        // Logique amÃ©liorÃ©e pour dÃ©terminer si l'Ã©tape est terminÃ©e
        let isDone = false;
        if (nbVerifs > 0) {
            // Une Ã©tape est terminÃ©e si toutes ses vÃ©rifications sont complÃ©tÃ©es OU sautÃ©es
            isDone = (nbDone + nbSkipped) === nbVerifs;
        } else {
            // Si pas de vÃ©rifications, considÃ©rer comme terminÃ©e si on a passÃ© Ã  l'Ã©tape suivante
            isDone = etape.numero < etapeNumero;
        }
        
        console.log(`[DEBUG SIDEBAR] Ã‰tape ${etape.numero}: isDone=${isDone}`);
        
        const isFuture = etape.numero > etapeNumero;
        
    const etapeCard = document.createElement('div');
    etapeCard.className = 'step-item';
    
    // DÃ©terminer le statut de l'Ã©tape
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
            <div class=\"step-card-header\" style=\"display:flex;align-items:center;justify-content:space-between;width:100%;\">
                <div class=\"step-info\" style=\"display:flex;align-items:center;gap:12px;flex:1;\">
                    <span class=\"step-number\">${etape.numero}</span>
                    <div class=\"step-title\" style=\"flex:1;\">${etape.titre || 'Ã‰tape ' + etape.numero}</div>
                </div>
                <div class=\"step-meta\" style=\"display:flex;align-items:center;gap:8px;margin-left:auto;\">
                    <div class=\"step-verif-count\" style=\"font-size:11px;color:#666;white-space:nowrap;font-weight:500;\">${nbDone + nbSkipped}/${nbVerifs} V.</div>
                </div>
            </div>
        `;
        if (!isCurrent) {
            etapeCard.addEventListener('click', async () => {
                // IMPORTANT : Sauvegarder avant de changer de page
                console.log('📝 [SIDEBAR ETAPE] Collecte et sauvegarde avant changement d\'étape...');
                collecterDonneesFormulaire();
                await sauvegarderVerification();
                await sauvegarderRondeEnCours();
                
                // MODIFICATION: Navigation vers la page d'étape (plan + vue 3D) au lieu de la vérification directe
                window.location.href = `etape.html?etape=${etape.numero}`;
            });
        }
    stepsList.appendChild(etapeCard);

        // Si c'est l'Ã©tape courante, afficher la liste des vÃ©rifications en dessous
        if (isCurrent) {
    const verifList = document.createElement('div');
            verifList.className = 'verif-list-accordion';
    verifList.style.cssText = 'margin-left: 0; display: flex; flex-direction: column; gap: 8px; margin-top: 10px;';
            const verifications = Object.values(etapeVerifs).sort((a, b) => a.verification_numero - b.verification_numero);
    verifications.forEach((verif, index) => {
        const isActive = index === verifNumero;
        const isDone = verif.status === 'completed';
        const isSkipped = verif.status === 'skipped';
        let isDisabled = false;
        
        // Logique de blocage séquentiel des vérifications (une par une)
        if (index > 0) {
            const prev = verifications[index - 1];
            if (!prev || prev.status !== 'completed') {
                isDisabled = true;
            }
        }
        if (index < verifNumero) isDisabled = false;
                const verifBtn = document.createElement('button');
                verifBtn.className = `nav-btn verif-card${isActive ? ' active' : ''}${isDone ? ' completed' : ''}${isSkipped ? ' skipped' : ''}`;
        if (isDisabled) {
            verifBtn.disabled = true;
            verifBtn.style.opacity = 0.5;
            verifBtn.style.cursor = 'not-allowed';
        }
        const stateDotColor = isDone ? 'green' : isSkipped ? 'orange' : 'gray';
                verifBtn.innerHTML = `
                    <span class=\"verif-state-dot ${stateDotColor}\" title=\"${isDone ? 'VÃ©rification effectuÃ©e' : isSkipped ? 'VÃ©rification sautÃ©e' : 'Non effectuÃ©e'}\"></span>
            VÃ©rification ${verif.verification_numero}
                    ${isDone ? '<i class=\\"fas fa-check\\" style=\\"margin-left: auto;\\"></i>' : ''}
                    ${isSkipped ? '<i class=\\"fas fa-forward\\" style=\\"margin-left: auto;\\"></i>' : ''}
                `;
        if (!isActive && !isDisabled) {
                    verifBtn.addEventListener('click', async () => {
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
}

// Fonction pour restaurer les valeurs dans l'interface
function restaurerValeursInterface() {
    console.log('[DEBUG] Restauration des valeurs statiques', verificationActuelle);
    // Restaurer les Ã©tats des Ã©quipements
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
            console.log(`[DEBUG] Mesure ${key} = ${value}`, input);
            if (input) input.value = value;
        });
    }
    // Restaurer le fonctionnement
    if (verificationActuelle.fonctionnement) {
        const input = document.querySelector(`input[name="functionality"][value="${verificationActuelle.fonctionnement}"]`);
        console.log(`[DEBUG] Fonctionnement = ${verificationActuelle.fonctionnement}`, input);
        if (input) input.checked = true;
    }
    // Restaurer les vÃ©rifications supplÃ©mentaires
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

// Fonction pour valider si la vÃ©rification est complÃ¨te
function validerVerificationComplete() {
    let isValid = true;
    let missingFields = [];
    
    // Si on a du contenu dynamique, valider les rÃ©ponses dynamiques
    const etapeVerifs = verificationsParEtape[etapeNumero];
    // Ajuster l'indexation : URL utilise 0,1,2... mais les donnÃ©es utilisent 1,2,3...
    const actualVerifNumero = verifNumero + 1;
    const currentVerif = etapeVerifs && etapeVerifs[actualVerifNumero];
    
    if (currentVerif && currentVerif.questionsList && currentVerif.questionsList.length > 0) {
        // Validation dynamique basÃ©e sur Excel
        const requiredQuestions = currentVerif.questionsList.length;
        const answeredQuestions = Object.keys(verificationActuelle.dynamicAnswers || {}).length;
        
        if (answeredQuestions < requiredQuestions) {
            isValid = false;
            missingFields.push(`RÃ©ponses aux questions (${answeredQuestions}/${requiredQuestions})`);
        }
    } else {
        // Validation statique classique
        const equipmentCount = Object.keys(verificationActuelle.equipmentStates || {}).length;
        if (equipmentCount < 2) {
            isValid = false;
            missingFields.push('Ã‰tats des Ã©quipements');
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
        showStatusMessage(`Veuillez complÃ©ter: ${missingFields.join(', ')}`, 'warning');
    }
    
    return isValid;
}

// Fonction pour sauvegarder la vÃ©rification
async function sauvegarderVerification() {
    console.log('ðŸ”¥ [DEBUG] sauvegarderVerification() appelÃ©e !');
    
    if (!verificationActuelle) {
        console.warn('[SAVE] Tentative de sauvegarde sans verificationActuelle. Annulation.');
        return;
    }

    // S'assurer que les derniÃ¨res donnÃ©es du formulaire sont collectÃ©es
    collecterDonneesFormulaire();

    // Le statut ('completed' ou 'Skip') est dÃ©fini par la fonction appelante
    // S'il n'est pas dÃ©fini, c'est une sauvegarde intermÃ©diaire
    if (!verificationActuelle.status) {
        verificationActuelle.status = 'in-progress';
    }

    const dataToSave = {
        ...verificationActuelle,
        heureFin: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        timestamp: getLocalDateTime()
    };

    // NOUVELLE LOGIQUE DE SAUVEGARDE UNIFIÃ‰E
    try {
        // 1. RÃ©cupÃ©rer l'objet global des vÃ©rifications
        let allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');

        // 2. S'assurer que l'objet pour la ronde actuelle existe
        if (!allVerifications[rondeId]) {
            allVerifications[rondeId] = {};
        }

        // 3. S'assurer que l'objet pour l'Ã©tape actuelle existe
        if (!allVerifications[rondeId][etapeNumero]) {
            allVerifications[rondeId][etapeNumero] = {};
        }

        // 4. Sauvegarder les donnÃ©es de la vÃ©rification actuelle (index 0-based)
        allVerifications[rondeId][etapeNumero][verifNumero] = dataToSave;

        // 5. RÃ©Ã©crire l'objet global dans le localStorage
        localStorage.setItem('verifications', JSON.stringify(allVerifications));
        
        console.log(`[SAVE] VÃ©rification ${etapeNumero}-${verifNumero} sauvegardÃ©e pour la ronde ${rondeId} avec le statut : ${dataToSave.status}`);

    } catch (error) {
        console.error('Erreur lors de la sauvegarde de la vÃ©rification dans la structure globale:', error);
        showStatusMessage("Erreur lors de la sauvegarde de la vÃ©rification.", "error");
    }
    
    // L'ancienne sauvegarde individuelle est maintenant obsolÃ¨te et peut Ãªtre supprimÃ©e si prÃ©sente
    const verifKey = `verification-${rondeId}-${etapeNumero}-${verifNumero}`;
    localStorage.removeItem(verifKey);

    // Sauvegarder les mesures en base de donnÃ©es
    console.log('ðŸ”¥ [DEBUG] Avant appel sauvegarderMesuresEnBase()');
    await sauvegarderMesuresEnBase();
    console.log('ðŸ”¥ [DEBUG] AprÃ¨s appel sauvegarderMesuresEnBase()');

    // Mettre Ã  jour l'Ã©tat gÃ©nÃ©ral de la ronde (progression, etc.)
    sauvegarderEtatRonde();
    
    // NOUVELLE FONCTIONNALITÃ‰ : Sauvegarde automatique dans la base de donnÃ©es
    await sauvegarderRondeEnCours();
    
    // Mettre Ã  jour le bouton "Valider le rapport"
    if (window.rondeStore && typeof window.rondeStore.getVerifications === 'function') {
        verificationsParEtape = window.rondeStore.getVerifications();
    }
    
    // Mettre Ã  jour la sidebar immÃ©diatement pour reflÃ©ter les changements
    console.log('[SAVE] Mise Ã  jour de la sidebar aprÃ¨s sauvegarde');
    updateSidebar();
    
    // Mettre Ã  jour la barre de progression globale
    updateGlobalProgressBar();
    
    // DEBUG : Afficher les donnÃ©es sauvegardÃ©es pour vÃ©rification
    try {
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        console.log('[DEBUG SAVE] DonnÃ©es sauvegardÃ©es dans localStorage:', rondeVerifications);
    } catch (error) {
        console.error('[DEBUG SAVE] Erreur lecture localStorage:', error);
    }
}

// Fonction pour collecter les donnÃ©es du formulaire
function collecterDonneesFormulaire() {
    // Collecter les Ã©tats des Ã©quipements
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
    
    // Collecter les vÃ©rifications supplÃ©mentaires
    verificationActuelle.additionalChecks = {};
    ['check-1', 'check-2', 'check-3'].forEach(id => {
        const input = document.getElementById(id);
        if (input) {
            verificationActuelle.additionalChecks[id] = input.checked;
        }
    });
    
    // Collecter les observations
    const observationText = document.getElementById('observationText');
    if (observationText) {
        verificationActuelle.observations = observationText.value;
    }
    
    // Collecter les rÃ©ponses dynamiques (NOUVEAU)
    collecterReponsesDynamiques();
    // Ajout : enregistrer l'heure de validation de la vÃ©rification
    verificationActuelle.heure = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// Fonction pour collecter toutes les rÃ©ponses dynamiques du DOM
function collecterReponsesDynamiques() {
    if (!verificationActuelle.dynamicAnswers) verificationActuelle.dynamicAnswers = {};
    
    console.log(`ðŸ”„ [COLLECT] Collecte des rÃ©ponses dynamiques pour vÃ©rification ${etapeNumero}-${verifNumero}`);
    
    // RÃ©cupÃ©rer la structure des questions pour enrichir avec les titres
    const etapeVerifs = verificationsParEtape[etapeNumero];
    const actualVerifNumero = verifNumero + 1;
    const currentVerif = etapeVerifs && etapeVerifs[actualVerifNumero];
    
    // Fonction helper pour enrichir une rÃ©ponse avec le titre
    function enrichirAvecTitre(questionId, reponse) {
        if (currentVerif && currentVerif.questionsList) {
            // Extraire le numÃ©ro de la question depuis l'ID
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
    
    // Inputs numÃ©riques dynamiques
    document.querySelectorAll('.dynamic-input[type="number"][data-question^="mesure-"]').forEach(input => {
        const questionId = String(input.getAttribute('data-question'));
        console.log('[COLLECT] Mesure', questionId, '=', input.value);
        
        // RÃ©cupÃ©rer l'unitÃ© depuis la configuration Excel
        let unite = '';
        const questionNumero = questionId.split('-')[1]; // Extraire le numÃ©ro de la question
        if (verificationsParEtape && verificationsParEtape[etapeNumero]) {
            const actualVerifNumero = verifNumero + 1;
            const verification = verificationsParEtape[etapeNumero][actualVerifNumero];
            if (verification && verification.questionsList) {
                const question = verification.questionsList.find(q => q.numero == questionNumero);
                if (question && question.options && question.options.unite) {
                    unite = question.options.unite;
                    console.log(`âœ… [COLLECT] UnitÃ© trouvÃ©e pour ${questionId}: ${unite}`);
                }
            }
        }
        
        let reponse = {
            type: 'mesure',
            valeur: input.value, // on garde la chaÃ®ne, mÃªme vide ou zÃ©ro
            unite: unite // Ajouter l'unitÃ© Ã  la rÃ©ponse
        };
        verificationActuelle.dynamicAnswers[questionId] = enrichirAvecTitre(questionId, reponse);
    });
    // Radios dynamiques (choix/statut)
    document.querySelectorAll('input[type="radio"][data-question^="statut-"]:checked').forEach(input => {
        const questionId = String(input.getAttribute('data-question'));
        console.log('[COLLECT] Statut', questionId, '=', input.value);
        let reponse = {
            type: 'statut',
            valeur: input.value
        };
        verificationActuelle.dynamicAnswers[questionId] = enrichirAvecTitre(questionId, reponse);
    });
    document.querySelectorAll('input[type="radio"][data-question^="choix-"]:checked').forEach(input => {
        const questionId = String(input.getAttribute('data-question'));
        console.log('[COLLECT] Choix', questionId, '=', input.value);
        let reponse = {
            type: 'choix',
            valeur: input.value
        };
        verificationActuelle.dynamicAnswers[questionId] = enrichirAvecTitre(questionId, reponse);
    });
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
    
    // Log final pour vÃ©rifier ce qui a Ã©tÃ© collectÃ©
    console.log(`ðŸ”„ [COLLECT] Collecte terminÃ©e. Total rÃ©ponses dynamiques:`, Object.keys(verificationActuelle.dynamicAnswers).length);
    console.log(`ðŸ”„ [COLLECT] DÃ©tail des rÃ©ponses:`, verificationActuelle.dynamicAnswers);
}

// Fonction pour aller Ã  la vÃ©rification prÃ©cÃ©dente
async function allerVerificationPrecedente() {
    if (verifNumero > 0) {
        // OPTIMISATION : Navigation cÃ´tÃ© client sans rechargement
        await naviguerVersVerificationOptimisee(etapeNumero, verifNumero - 1);
    } else if (etapeNumero > 1) {
        // Aller Ã  la derniÃ¨re vÃ©rification de l'Ã©tape prÃ©cÃ©dente (ici on doit recharger car changement d'Ã©tape)
        window.location.href = `verification.html?etape=${etapeNumero - 1}&verification=4`;
    } else {
        window.location.href = `etape.html?etape=${etapeNumero}`;
    }
}

// ===== NAVIGATION SPA ULTRA-RAPIDE POUR VÃ‰RIFICATIONS =====
async function naviguerVersVerificationOptimisee(nouvelleEtape, nouvelleVerif, options = {}) {
    try {
        const startTime = performance.now();
        console.log(`ðŸš€ [SPA VERIF] Navigation instantanÃ©e vers Ã©tape ${nouvelleEtape}, vÃ©rification ${nouvelleVerif}`);
        
        // PHASE 1 : Sauvegarde ultra-rapide
        await sauvegarderVerification();
        
        // PHASE 2 : Mise Ã  jour instantanÃ©e des variables
        etapeNumero = nouvelleEtape;
        verifNumero = nouvelleVerif;
        
        // PHASE 3 : URL mise Ã  jour (instantanÃ©)
        if (!options.fromHistory) {
            window.history.pushState(
                { etape: etapeNumero, verification: verifNumero }, 
                `VÃ©rification ${etapeNumero}-${verifNumero}`,
                `verification.html?etape=${etapeNumero}&verification=${verifNumero}`
            );
        }
        
        // PHASE 4 : Chargement intelligent des donnÃ©es (pas de rÃ©initialisation brutale)
        const actualVerifNumero = verifNumero + 1;
        
        // CrÃ©er une structure de base propre
        const baseVerification = {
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
        
        // PHASE 5 : Chargement donnÃ©es sauvegardÃ©es AVANT rÃ©initialisation
        const dataLoaded = chargerDonneesSauvegardees();
        
        // Si aucune donnÃ©e sauvegardÃ©e, utiliser la structure de base
        if (!dataLoaded) {
            verificationActuelle = baseVerification;
            console.log('ðŸ”„ [SPA VERIF] Nouvelle vÃ©rification - structure de base utilisÃ©e');
        } else {
            console.log('ðŸ”„ [SPA VERIF] DonnÃ©es sauvegardÃ©es restaurÃ©es avec succÃ¨s');
        }
        
        // PHASE 6 : Animation de transition douce
        addSPATransitionAnimation();
        
        // PHASE 7 : Mise Ã  jour interface (DOM uniquement, pas de rÃ©seau)
        updateUIOptimisee();
        
        // PHASE 8 : Indicateur de performance
        const navTime = Math.round(performance.now() - startTime);
        showSPAVerificationPerformance(navTime);
        
        console.log(`ðŸš€ [SPA VERIF] Navigation SPA terminÃ©e en ${navTime}ms (ULTRA-RAPIDE !)`);
        
    } catch (error) {
        console.error('ðŸš¨ [SPA VERIF] Erreur navigation SPA, fallback classique:', error);
        // Fallback vers navigation classique si erreur
        window.location.href = `verification.html?etape=${nouvelleEtape}&verification=${nouvelleVerif}`;
    }
}

// Fonction pour afficher l'indicateur de performance SPA
function showSPAVerificationPerformance(navTime) {
    // CrÃ©er l'indicateur s'il n'existe pas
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
        message = `${navTime}ms - INSTANTANÃ‰!`;
        icon = 'âš¡';
    } else if (navTime < 50) {
        message = `${navTime}ms - Ultra-rapide`;
        icon = 'ðŸš€';
    } else {
        message = `${navTime}ms - Rapide`;
        icon = 'âœ…';
    }
    
    indicator.innerHTML = `
        <span style="color: #FFD700; animation: pulse 1s infinite;">${icon}</span>
        <span style="margin-left: 6px;">VÃ©rif SPA ${message}</span>
    `;
    
    // Afficher et masquer
    indicator.style.display = 'block';
    setTimeout(() => {
        if (indicator) {
            indicator.style.display = 'none';
        }
    }, 2500);
}

// ===== NAVIGATION SPA CROSS-PAGE (VÃ‰RIFICATIONS â†” Ã‰TAPES) =====
async function navigateToEtapeSPA(etapeNum) {
    try {
        const startTime = performance.now();
        console.log(`ðŸš€ [SPA CROSS] Navigation ultra-rapide vers etape.html?etape=${etapeNum}`);
        
        // 1. Animation de sortie ultra-rapide
        const mainContent = document.querySelector('.main-content') || document.querySelector('.verification-container') || document.body;
        if (mainContent) {
            mainContent.style.transition = 'opacity 0.15s ease-out, transform 0.15s ease-out';
            mainContent.style.opacity = '0.3';
            mainContent.style.transform = 'translateX(-30px)';
        }
        
        // 2. Sauvegarde des donnÃ©es dans sessionStorage pour continuitÃ©
        try {
            const crossPageData = {
                fromVerification: true,
                etapeNumero: etapeNumero,
                verifNumero: verifNumero,
                lastVerification: verificationActuelle,
                timestamp: Date.now()
            };
            sessionStorage.setItem('spaNavigationData', JSON.stringify(crossPageData));
            console.log('ðŸš€ [SPA CROSS] DonnÃ©es sauvegardÃ©es pour continuitÃ© SPA');
        } catch (error) {
            console.warn('ðŸš€ [SPA CROSS] Erreur sauvegarde session:', error);
        }
        
        // 3. Petit dÃ©lai pour l'animation + navigation
        await new Promise(resolve => setTimeout(resolve, 150));
        
        // 4. Navigation avec paramÃ¨tre spÃ©cial pour indiquer SPA cross-page
        const targetUrl = `etape.html?etape=${etapeNum}&spa_from=verification&verif=${verifNumero}`;
        
        const navTime = Math.round(performance.now() - startTime);
        console.log(`ðŸš€ [SPA CROSS] Navigation initiÃ©e en ${navTime}ms vers ${targetUrl}`);
        
        // 5. Navigation avec effet de continuitÃ©
        window.location.href = targetUrl;
        
    } catch (error) {
        console.error('ðŸš¨ [SPA CROSS] Erreur navigation SPA:', error);
        // Fallback navigation classique
        window.location.href = `etape.html?etape=${etapeNum}`;
    }
}

// ===== ANIMATION SPA CROSS-PAGE RETOUR VERS VÃ‰RIFICATIONS =====
function addSPACrossPageAnimationVerification() {
    const mainContent = document.querySelector('.main-content') || document.querySelector('.verification-container') || document.body;
    if (mainContent) {
        // Animation d'entrÃ©e depuis etape
        mainContent.style.opacity = '0.3';
        mainContent.style.transform = 'translateX(-30px)';
        mainContent.style.transition = 'opacity 0.3s ease-out, transform 0.3s ease-out';
        
        setTimeout(() => {
            mainContent.style.opacity = '1';
            mainContent.style.transform = 'translateX(0)';
        }, 50);
        
        // Reset aprÃ¨s animation
        setTimeout(() => {
            mainContent.style.transition = '';
        }, 350);
        
        console.log('ðŸ”„ [SPA CROSS] Animation d\'entrÃ©e vers vÃ©rifications appliquÃ©e');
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
        
        // Retour Ã  la normale aprÃ¨s un micro-dÃ©lai
        setTimeout(() => {
            mainContent.style.opacity = '1';
            mainContent.style.transform = 'translateX(0)';
        }, 50);
        
        // Nettoyer les styles aprÃ¨s l'animation
        setTimeout(() => {
            mainContent.style.transition = '';
            mainContent.style.transform = '';
        }, 200);
    }
}

// Fonction de mise Ã  jour d'interface optimisÃ©e SPA (ULTRA-RAPIDE)
function updateUIOptimisee() {
    console.log('ðŸš€ [SPA UI] Mise Ã  jour ultra-rapide de l\'interface');
    
    // 1. Mettre Ã  jour le titre de la vÃ©rification
    const verificationTitle = document.getElementById('verificationTitle');
    if (verificationTitle) {
        const actualVerifNumero = verifNumero + 1;
        verificationTitle.textContent = `VÃ©rification ${actualVerifNumero}`;
    }
    
    // 2. Mettre Ã  jour l'indicateur d'Ã©tape
    const etapeIndicator = document.getElementById('etapeIndicator');
    if (etapeIndicator) {
        const actualVerifNumero = verifNumero + 1;
        const etapeVerifsObjet = verificationsParEtape[etapeNumero] || {};
        const totalVerifs = Object.keys(etapeVerifsObjet).length;
        etapeIndicator.textContent = `Ã‰tape ${actualVerifNumero}/${totalVerifs}`;
    }
    
    // 3. RÃ©gÃ©nÃ©rer le contenu de la vÃ©rification (DOM seulement)
    const dynamicGenerated = genererContenuVerificationDynamique();
    
    // 4. RESTAURATION COMPLÃˆTE DES DONNÃ‰ES (CRITIQUE !)
    if (!dynamicGenerated) {
        // Interface statique classique
        restaurerValeursInterface();
    } else {
        // Interface dynamique
        restaurerReponsesDynamiques();
    }
    
    // 5. TOUJOURS restaurer observations + photos (asynchrone pour performance)
    setTimeout(() => {
        // Observations
        const observationText = document.getElementById('observationText');
        if (observationText && verificationActuelle.observations) {
            observationText.value = verificationActuelle.observations;
            console.log('ðŸš€ [SPA UI] Observation restaurÃ©e:', verificationActuelle.observations);
        }
        
        // Photos
        if (verificationActuelle.photos && verificationActuelle.photos.length > 0) {
            console.log('ðŸš€ [SPA UI] Restauration photos:', verificationActuelle.photos.length, verificationActuelle.photos);
            afficherMiniaturePhoto();
        } else {
            console.log('ðŸš€ [SPA UI] Aucune photo Ã  restaurer:', verificationActuelle.photos);
        }
    }, 10); // DÃ©lai minimal pour performance SPA
    
    // 6. Mise Ã  jour indicateurs et navigation
    updateProgressIndicators();
    updateSidebar();
    updateNavigationButtons();
    
    console.log('ðŸš€ [SPA UI] Interface SPA mise Ã  jour avec restauration complÃ¨te');
}

// Fonction pour aller Ã  la vÃ©rification suivante
async function allerVerificationSuivante() {
    // CORRECTION : Utiliser la nouvelle structure de tableau pour la dÃ©tection de la derniÃ¨re vÃ©rification
    let isLastVerif = false;
    
    if (etapesData.length > 0) {
        const lastEtapeNum = etapesData[etapesData.length - 1].numero;
        
        // CORRECTION : Utiliser la structure OBJET (pas tableau)
        const lastEtapeVerifsObjet = verificationsParEtape[lastEtapeNum] || {};
        const lastEtapeVerifsKeys = Object.keys(lastEtapeVerifsObjet).map(Number).sort((a, b) => a - b);
        
        if (lastEtapeVerifsKeys.length > 0) {
            const lastVerifNum = lastEtapeVerifsKeys[lastEtapeVerifsKeys.length - 1]; // Plus grand numero
            const currentVerifNum = verifNumero + 1; // Convertir 0-based vers 1-based
            
            // On est Ã  la derniÃ¨re vÃ©rification si on est Ã  la derniÃ¨re Ã©tape ET au dernier numero
            isLastVerif = (etapeNumero === lastEtapeNum && currentVerifNum === lastVerifNum);
            
            console.log('DEBUG allerVerificationSuivante isLastVerif CORRIGÃ‰:', {
                etapeNumero,
                lastEtapeNum,
                verifNumero,
                currentVerifNum,
                lastVerifNum,
                isLastVerif,
                lastEtapeVerifsKeys
            });
        }
    }

    if (isLastVerif) {
        console.log('ðŸš€ [OPTIM] Finalisation ultra-rapide de la ronde...');
        const startTime = performance.now();
        
        // OPTIMISATION : Traitement en parallÃ¨le et cache des donnÃ©es
        try {
            const now = new Date();
            const heureFin = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
            
            // CACHE : Une seule lecture du localStorage
            const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
            const user = JSON.parse(localStorage.getItem('user') || '{}');
            const typeObj = localStorage.getItem('rondeActuelleType') ? JSON.parse(localStorage.getItem('rondeActuelleType')) : null;
            
            // OPTIMISATION : Trouver la ronde une seule fois
            let ronde = rondes.find(r => r.id === rondeId);
            
            if (ronde) {
                // OPTIMISATION : Mise Ã  jour en lot
                ronde.heureFin = heureFin;
                ronde.dateFin = getLocalDateTime();
                ronde.statut = 'terminee';
                ronde.progression = 100;
                
                // CACHE : Extraire les donnÃ©es nÃ©cessaires pour l'insertion DB
                // Correction : on envoie l'ID numÃ©rique pour la colonne id, et l'ID lisible nettoyÃ© pour id_lisible
                let idNumerique = Number(ronde.id) || Number(rondeId) || null;
                
                // Si l'ID n'est pas numÃ©rique, gÃ©nÃ©rer un nouvel ID compatible PostgreSQL integer
                if (!idNumerique || isNaN(idNumerique)) {
                    // GÃ©nÃ©rer un ID basÃ© sur les derniers chiffres du timestamp pour rester dans les limites integer
                    const timestamp = Date.now();
                    // Prendre les 9 derniers chiffres pour rester sous la limite PostgreSQL (2,147,483,647)
                    idNumerique = parseInt(timestamp.toString().slice(-9));
                    
                    // SÃ©curitÃ© : vÃ©rifier que l'ID ne dÃ©passe pas la limite PostgreSQL integer
                    const MAX_POSTGRES_INT = 2147483647;
                    if (idNumerique > MAX_POSTGRES_INT) {
                        // Si c'est encore trop grand, utiliser un ID plus petit
                        idNumerique = parseInt(timestamp.toString().slice(-8)) || Math.floor(Math.random() * 1000000);
                    }
                    
                    console.log('[DEBUG] ID numÃ©rique gÃ©nÃ©rÃ© automatiquement (compatible PostgreSQL):', idNumerique);
                }
                
                // VÃ©rification finale de la compatibilitÃ© PostgreSQL
                const MAX_POSTGRES_INT = 2147483647;
                if (idNumerique > MAX_POSTGRES_INT) {
                    console.warn('[DEBUG] ID trop grand pour PostgreSQL, gÃ©nÃ©ration d\'un nouvel ID');
                    idNumerique = Math.floor(Math.random() * 1000000) + Date.now() % 1000000;
                    console.log('[DEBUG] Nouvel ID gÃ©nÃ©rÃ©:', idNumerique);
                }
                
                let idLisible = cleanRondeId(localStorage.getItem('rondeActuelleIdLisible'));
                if (!idLisible) {
                    // Fallback : utiliser rondeId nettoyÃ©
                    idLisible = cleanRondeId(rondeId);
                }
                
                // RÃ©cupÃ©ration sÃ©curisÃ©e de userId
                let userId = user && user.id ? user.id : null;
                if (!userId) {
                    // Fallback : essayer de rÃ©cupÃ©rer depuis localStorage
                    const storedUser = JSON.parse(localStorage.getItem('user') || '{}');
                    userId = storedUser.id || null;
                }
                
                // RÃ©cupÃ©ration sÃ©curisÃ©e de typeId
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
                        // Si c'est dÃ©jÃ  un nombre, l'utiliser directement
                        if (!isNaN(storedTypeId)) {
                            typeId = parseInt(storedTypeId);
                            console.log('[DEBUG] TypeId numÃ©rique direct:', typeId);
                        } else if (storedTypeId.startsWith('type_')) {
                            // Format type_timestamp_id - extraire le dernier nombre aprÃ¨s le dernier underscore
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
                            console.log('[DEBUG] TypeObj parsÃ©:', typeObj);
                            let candidateId = typeObj.id || typeObj.type_id || null;
                            
                            if (candidateId) {
                                if (!isNaN(candidateId)) {
                                    typeId = parseInt(candidateId);
                                    console.log('[DEBUG] TypeId depuis typeObj (numÃ©rique):', typeId);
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
                
                // Validation finale du typeId - rÃ©cupÃ©ration depuis la base
                if (!typeId || isNaN(typeId)) {
                    console.warn('[DEBUG] TypeId non numÃ©rique, rÃ©cupÃ©ration depuis la base de donnÃ©es');
                    
                    try {
                        // RÃ©cupÃ©rer la liste des types de ronde depuis la base
                        const typesResult = await ipcRenderer.invoke('get-ronde-types');
                        if (typesResult.success && typesResult.types && typesResult.types.length > 0) {
                            console.log('[DEBUG] Types de ronde disponibles:', typesResult.types);
                            
                            // Chercher le type par nom ou ID stockÃ©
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
                                        console.log('[DEBUG] Type trouvÃ© par nom:', matchingType);
                                    }
                                } catch (e) {
                                    console.warn('[DEBUG] Erreur parsing storedType:', e);
                                }
                            }
                            
                            // 2. Chercher par ID stockÃ© (format type_xxx_yyy)
                            if (!matchingType && storedTypeId && storedTypeId.startsWith('type_')) {
                                matchingType = typesResult.types.find(t => 
                                    t.id && t.id.toString() === storedTypeId
                                );
                                if (matchingType) {
                                    console.log('[DEBUG] Type trouvÃ© par ID stockÃ©:', matchingType);
                                }
                            }
                            
                            // 3. Utiliser le premier type disponible si rien trouvÃ©
                            if (!matchingType) {
                                matchingType = typesResult.types[0];
                                console.warn('[DEBUG] Aucun type correspondant trouvÃ©, utilisation du premier type disponible:', matchingType);
                            }
                            
                            // Utiliser l'ID entier de la base de donnÃ©es directement
                            if (matchingType && matchingType.id) {
                                typeId = matchingType.id; // L'ID de la base est dÃ©jÃ  un entier
                                console.log('[DEBUG] TypeId utilisÃ© depuis la base (entier):', typeId);
                            }
                        } else {
                            console.error('[DEBUG] Aucun type de ronde disponible dans la base');
                            alert('Erreur : Aucun type de ronde disponible. Veuillez contacter l\'administrateur.');
                            return;
                        }
                    } catch (error) {
                        console.error('[DEBUG] Erreur lors de la rÃ©cupÃ©ration des types depuis la base:', error);
                        alert('Erreur : Impossible de rÃ©cupÃ©rer les types de ronde. Veuillez rÃ©essayer.');
                        return;
                    }
                    
                    // VÃ©rification finale
                    if (!typeId || isNaN(typeId)) {
                        console.error('[DEBUG] Impossible de dÃ©terminer un typeId valide');
                        alert('Erreur : Type de ronde invalide. Veuillez redÃ©marrer la ronde.');
                        return;
                    }
                }
                
                // RÃ©cupÃ©ration sÃ©curisÃ©e de dateDebut
                let dateDebut = ronde.dateDebut || ronde.date_debut || localStorage.getItem('rondeDateDebut') || null;
                if (!dateDebut) {
                    // Fallback : utiliser la date actuelle
                    dateDebut = getLocalDateTime();
                }
                
                const insertData = {
                    id: idNumerique,
                    idLisible: idLisible,
                    userId: userId,
                    typeId: typeId,
                    dateDebut: dateDebut
                };
                
                console.log('[DEBUG] insertData envoyÃ© Ã  insert-ronde:', insertData);
                
                // VÃ©rification finale des paramÃ¨tres critiques
                if (!insertData.userId) {
                    console.error('[DEBUG] UserId manquant pour insert-ronde');
                    alert('Erreur : Utilisateur non identifiÃ©. Veuillez vous reconnecter.');
                    return;
                }
                
                if (!insertData.typeId || isNaN(insertData.typeId)) {
                    console.warn('[DEBUG] TypeId potentiellement problÃ©matique, mais on continue:', insertData.typeId);
                    // On transforme en entier valide pour Ã©viter l'erreur
                    insertData.typeId = parseInt(insertData.typeId) || 1;
                }
                
                console.log('[DEBUG] ParamÃ¨tres finaux pour insert-ronde:', insertData);
                
                // OPTIMISATION : Sauvegarde localStorage immÃ©diate
                localStorage.setItem('rondes', JSON.stringify(rondes));
                localStorage.setItem('rondeHeureFin', heureFin);
                localStorage.setItem('rondeActuelleHeureFin', heureFin);
                console.log('[DEBUG] Heure de fin sauvegardÃ©e:', heureFin);
                
                console.log('ðŸŽ‰ [OPTIM] Ronde sauvegardÃ©e en mÃ©moire:', ronde);
                
                // ðŸš€ PHASE 2 : Export des donnÃ©es de rapport pour affichage instantanÃ©
                try {
                    if (window.rondeStore && window.rondeStore.isReady()) {
                        const rapportData = window.rondeStore.exportForRapport(rondeId);
                        sessionStorage.setItem('rapportData', JSON.stringify(rapportData));
                        console.log('ðŸš€ [RAPPORT] DonnÃ©es de rapport prÃ©-gÃ©nÃ©rÃ©es et mises en cache');
                    } else {
                        console.warn('ðŸš€ [RAPPORT] Store non disponible, rapport utilisera le mode legacy');
            }
        } catch (error) {
                    console.error('ðŸš€ [RAPPORT] Erreur lors de la prÃ©-gÃ©nÃ©ration:', error);
                }
                
                // OPTIMISATION : Insertion DB en arriÃ¨re-plan + navigation immÃ©diate
                const dbPromise = ipcRenderer.invoke('insert-ronde', insertData).then(async (insertResponse) => {
                    if (insertResponse && insertResponse.success && insertResponse.numericId) {
                        window.numericRondeId = insertResponse.numericId;
                        localStorage.setItem('numericRondeId', insertResponse.numericId);
                        console.log('[DEBUG] ID numÃ©rique de la ronde stockÃ©:', insertResponse.numericId);
                        
                        // Sauvegarder toutes les mesures qui n'ont pas pu Ãªtre sauvegardÃ©es pendant la ronde
                        try {
                            await sauvegarderToutesMesuresEnFinDeRonde();
                            console.log('âœ… [MESURES] Sauvegarde finale des mesures terminÃ©e');
                        } catch (error) {
                            console.error('âŒ [MESURES] Erreur lors de la sauvegarde finale:', error);
                        }
                        
                        // Navigation vers la page de rapport UNIQUEMENT aprÃ¨s succÃ¨s
                        window.location.href = 'rapport_ronde.html';
                    } else {
                        console.error('[ERREUR] insert-ronde n\'a pas retournÃ© d\'ID numÃ©rique !', insertResponse);
                        alert('[ERREUR] insert-ronde n\'a pas retournÃ© d\'ID numÃ©rique ! ' + JSON.stringify(insertResponse));
                    }
                }).catch(e => {
                    console.error('Erreur insertion DB (traitement insert-ronde):', e);
                    alert('Erreur insertion DB (traitement insert-ronde): ' + e.message);
                });
                
                // NAVIGATION IMMÃ‰DIATE sans attendre la DB
                // const navigationTime = performance.now();
                // console.log(`ðŸš€ [OPTIM] Finalisation terminÃ©e en ${Math.round(navigationTime - startTime)}ms`);
                // console.log('ðŸŽ¯ [OPTIM] Navigation immÃ©diate vers rapport (DB en arriÃ¨re-plan)');
                // window.location.href = 'rapport_ronde.html';
                // dbPromise.then(() => {
                //     console.log('âœ… [OPTIM] Insertion DB terminÃ©e en arriÃ¨re-plan');
                // });
                
            } else {
                console.error('Ronde non trouvÃ©e pour finalisation');
                window.location.href = 'rapport_ronde.html';
            }
            
        } catch (error) {
            console.error('Erreur lors de la finalisation optimisÃ©e:', error);
            // Fallback vers navigation simple
        window.location.href = 'rapport_ronde.html';
        }
        
        return;
    }

    // CORRECTION : Navigation normale avec la structure OBJET (pas tableau)
    const etapeVerifsObjet = verificationsParEtape[etapeNumero] || {};
    const etapeVerifsKeys = Object.keys(etapeVerifsObjet).map(Number).sort((a, b) => a - b);
    
    console.log('DEBUG navigation normale CORRIGÃ‰E:', {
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
    
    // VÃ©rifier s'il y a une vÃ©rification suivante dans la mÃªme Ã©tape
    if (etapeVerifsKeys.includes(nextVerifNum)) {
        // OPTIMISATION : Navigation cÃ´tÃ© client sans rechargement de page
        console.log(`Navigation vers vÃ©rification ${verifNumero + 1} de l'Ã©tape ${etapeNumero}`);
        await naviguerVersVerificationOptimisee(etapeNumero, verifNumero + 1);
    } else if (etapeNumero < etapesData[etapesData.length - 1].numero) {
        // Fin des vÃ©rifications de l'Ã©tape actuelle - aller Ã  la page de l'Ã©tape suivante
        const nextEtapeNum = etapesData.find(e => e.numero > etapeNumero)?.numero;
        console.log(`Fin des vÃ©rifications de l'Ã©tape ${etapeNumero}, navigation vers Ã©tape ${nextEtapeNum}`);
        window.location.href = `etape.html?etape=${nextEtapeNum}`;
    } else {
        // Par sÃ©curitÃ©, aller Ã  la synthÃ¨se
        console.log('ðŸ”„ Navigation par sÃ©curitÃ© vers la synthÃ¨se');
        const now = new Date();
        const heureFin = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        localStorage.setItem('rondeHeureFin', heureFin);
        localStorage.setItem('rondeActuelleHeureFin', heureFin);
        console.log('[DEBUG] Heure de fin sauvegardÃ©e (sÃ©curitÃ©):', heureFin);
            window.location.href = 'rapport_ronde.html';
    }
}

// Fonction pour mettre Ã  jour les boutons de navigation
function updateNavigationButtons() {
    const prevVerifBtn = document.getElementById('prevVerifBtn');
    const nextVerifBtn = document.getElementById('nextVerifBtn');
    const saveVerificationBtn = document.getElementById('saveVerificationBtn');

    if (prevVerifBtn) {
        prevVerifBtn.disabled = (verifNumero === 0 && etapeNumero === 1);
    }

    // CORRECTION : DÃ©tection de la derniÃ¨re vÃ©rification avec la nouvelle structure
    let isLastVerif = false;
    
    if (etapesData.length > 0) {
        const lastEtapeNum = etapesData[etapesData.length - 1].numero;
        
        // CORRECTION : Utiliser la structure OBJET (pas tableau)
        const lastEtapeVerifsObjet = verificationsParEtape[lastEtapeNum] || {};
        const lastEtapeVerifsKeys = Object.keys(lastEtapeVerifsObjet).map(Number).sort((a, b) => a - b);
        
        if (lastEtapeVerifsKeys.length > 0) {
            const lastVerifNum = lastEtapeVerifsKeys[lastEtapeVerifsKeys.length - 1]; // Plus grand numero
            const currentVerifNum = verifNumero + 1; // Convertir 0-based vers 1-based
            
            // On est Ã  la derniÃ¨re vÃ©rification si on est Ã  la derniÃ¨re Ã©tape ET au dernier numero
            isLastVerif = (etapeNumero === lastEtapeNum && currentVerifNum === lastVerifNum);
            
            console.log('DEBUG isLastVerif CORRIGÃ‰:', {
                etapeNumero,
                lastEtapeNum,
                verifNumero,
                currentVerifNum,
                lastVerifNum,
                isLastVerif,
                lastEtapeVerifsKeys
            });
        }
    }

    if (nextVerifBtn && saveVerificationBtn) {
        if (isLastVerif) {
            saveVerificationBtn.innerHTML = '<i class="fas fa-check-circle"></i> Terminer la ronde';
            saveVerificationBtn.style.backgroundColor = '#27ae60'; // Vert pour indiquer la fin
            saveVerificationBtn.style.fontSize = '1.1em';
            saveVerificationBtn.style.fontWeight = 'bold';
            nextVerifBtn.style.display = 'none';
            console.log('ðŸŽ¯ Bouton "Terminer la ronde" affichÃ© pour la derniÃ¨re vÃ©rification');
    } else {
            saveVerificationBtn.innerHTML = '<i class="fas fa-check"></i> Enregistrer et continuer';
            saveVerificationBtn.style.backgroundColor = ''; // Retour au style par dÃ©faut
            saveVerificationBtn.style.fontSize = '';
            saveVerificationBtn.style.fontWeight = '';
            nextVerifBtn.style.display = '';
        }
    }
}

// NOUVELLE FONCTIONNALITÃ‰ : Sauvegarde automatique de la ronde en cours dans la base de donnÃ©es
async function sauvegarderRondeEnCours() {
    try {
        console.log('ðŸ”„ [AUTO-SAVE] Sauvegarde automatique de la ronde en cours...');
        
        // RÃ©cupÃ©rer les informations de l'utilisateur connectÃ©
        const user = JSON.parse(localStorage.getItem('user') || '{}');
        const userId = user.id || user.userId;
        
        console.log('ðŸ‘¤ [AUTO-SAVE DEBUG] Utilisateur:', user);
        console.log('ðŸ‘¤ [AUTO-SAVE DEBUG] User ID:', userId);
        
        if (!userId) {
            console.warn('[AUTO-SAVE] Aucun utilisateur connectÃ© trouvÃ©');
            return;
        }
        
        // RÃ©cupÃ©rer les informations de la ronde
        const rondeIdLisible = localStorage.getItem('rondeActuelleIdLisible') || rondeId;
        const typeRondeId = localStorage.getItem('rondeActuelleTypeId');
        const typeRondeNom = localStorage.getItem('rondeActuelleTypeNom');
        const site = localStorage.getItem('rondeActuelleSite') || 'Non spÃ©cifiÃ©';
        const dateDebut = localStorage.getItem('rondeActuelleDateDebut');
        const heureDebut = localStorage.getItem('rondeActuelleHeureDebut');
        
        console.log('ðŸ”„ [AUTO-SAVE DEBUG] DonnÃ©es de ronde:');
        console.log('  - rondeIdLisible:', rondeIdLisible);
        console.log('  - typeRondeId:', typeRondeId);
        console.log('  - dateDebut:', dateDebut);
        console.log('  - heureDebut:', heureDebut);
        console.log('  - etapeNumero:', etapeNumero);
        console.log('  - verifNumero:', verifNumero);
        
        // Calculer la progression
        const progression = calculateProgression(etapesData, verificationsParEtape);
        console.log('ðŸ“Š [AUTO-SAVE DEBUG] Progression calculÃ©e:', progression + '%');
        
        // RÃ©cupÃ©rer toutes les vÃ©rifications de la ronde
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        
        console.log('âœ… [AUTO-SAVE DEBUG] VÃ©rifications trouvÃ©es:', Object.keys(rondeVerifications));
        
        // PrÃ©parer les donnÃ©es de la ronde
        const rondeData = {
            id_lisible: rondeIdLisible,
            user_id: userId,
            type_id: typeRondeId,
            date_debut: getLocalDateTime(), // Utiliser l'heure locale française
            date_fin: null, // null car la ronde est en cours
            statut: 'en_cours',
            commentaire: `Progression: ${progression}% - Ã‰tape ${etapeNumero}, VÃ©rification ${verifNumero + 1}`,
            progression: progression,
            heure_debut: heureDebut && heureDebut !== 'null' && heureDebut !== 'undefined' ? heureDebut : null,
            heure_fin: null,
            derniere_etape: etapeNumero,
            derniere_verification: verifNumero,
            verifications_data: JSON.stringify(rondeVerifications)
        };
        
        console.log('ðŸ“Š [AUTO-SAVE] DonnÃ©es de la ronde Ã  sauvegarder:', rondeData);
        
        // Sauvegarder dans la base de donnÃ©es via IPC
        console.log('ðŸ”Œ [AUTO-SAVE DEBUG] IPC disponible:', typeof window.electron !== 'undefined');
        console.log('ðŸ”Œ [AUTO-SAVE DEBUG] window.electron.invoke disponible:', typeof window.electron?.invoke === 'function');
        
        if (window.electron && window.electron.invoke) {
            console.log('ðŸ”Œ [AUTO-SAVE] Appel IPC...');
            const result = await window.electron.invoke('sauvegarder-ronde-en-cours', rondeData);
            
            console.log('ðŸ“‹ [AUTO-SAVE DEBUG] RÃ©sultat IPC:', result);
            
            if (result && result.success) {
                console.log('âœ… [AUTO-SAVE] Ronde sauvegardÃ©e avec succÃ¨s dans la base de donnÃ©es');
            } else {
                console.error('âŒ [AUTO-SAVE] Erreur lors de la sauvegarde:', result?.error);
            }
        } else {
            console.warn('[AUTO-SAVE] IPC non disponible, sauvegarde locale uniquement');
        }
        
    } catch (error) {
        console.error('âŒ [AUTO-SAVE] Erreur lors de la sauvegarde automatique:', error);
        console.error('âŒ [AUTO-SAVE] Stack trace:', error.stack);
    }
}

// Fonction pour sauvegarder l'Ã©tat de la ronde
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
                console.warn('âš ï¸ [DATE] Erreur lors de la crÃ©ation de la date:', error);
                ronde.dateDernierAcces = getLocalDateTime();
            }
            // Calculer la progression
            const totalVerifications = etapesData.length * 5;
            const currentPosition = (etapeNumero - 1) * 5 + verifNumero + 1;
            const skippedVerifications = etapesData.reduce((acc, etape) => acc + etape.skippedCount, 0);
            ronde.progression = Math.round(((currentPosition + skippedVerifications) / totalVerifications) * 100);
            if (!ronde.idLisible && idLisible) {
                ronde.idLisible = idLisible;
            }
            localStorage.setItem('rondes', JSON.stringify(rondes));
        }
    } catch (error) {
        console.error('Erreur lors de la sauvegarde de l\'Ã©tat:', error);
    }
}

// Fonctions utilitaires pour les messages
function showStatusMessage(message, type = 'error') {
    // Supprimer l'ancienne alerte si elle existe
    const oldAlert = document.querySelector('.floating-alert');
    if (oldAlert) {
        oldAlert.remove();
    }

    // CrÃ©er la nouvelle alerte
    const alert = document.createElement('div');
    alert.className = `floating-alert ${type}`;
    
    // DÃ©finir l'icÃ´ne selon le type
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
    
    // Supprimer l'alerte aprÃ¨s l'animation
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

// Fonction pour gÃ©nÃ©rer dynamiquement le contenu des vÃ©rifications depuis Excel
function genererContenuVerificationDynamique() {
    const verificationBody = document.querySelector('.verification-body');
    if (!verificationBody) return;
    
    // Palette de couleurs cyclique (doit Ãªtre accessible partout dans la fonction)
    const colorClasses = [
        'bloc-couleur-1', 'bloc-couleur-2', 'bloc-couleur-3', 
        'bloc-couleur-4', 'bloc-couleur-5', 'bloc-couleur-6',
        'bloc-couleur-7', 'bloc-couleur-8', 'bloc-couleur-9',
        'bloc-couleur-10', 'bloc-couleur-11', 'bloc-couleur-12',
        'bloc-couleur-13', 'bloc-couleur-14', 'bloc-couleur-15'
    ];

    // VÃ©rifier s'il y a des questions spÃ©cifiques dans Excel pour cette Ã©tape/vÃ©rification
    const etapeVerifs = verificationsParEtape[etapeNumero];
    
    console.log('DEBUG genererContenuVerificationDynamique:', {
        etapeNumero,
        verifNumero,
        verificationsParEtape,
        etapeVerifs,
        etapeVerifsKeys: etapeVerifs ? Object.keys(etapeVerifs) : 'N/A'
    });
    
    // Ajuster l'indexation : URL utilise 0,1,2... mais les donnÃ©es utilisent 1,2,3...
    const actualVerifNumero = verifNumero + 1;
    const currentVerif = etapeVerifs && etapeVerifs[actualVerifNumero];
    
    console.log('DEBUG currentVerif:', currentVerif);
    
    // Cas : aucune vÃ©rification pour cette Ã©tape
    if (!currentVerif || !currentVerif.questionsList || currentVerif.questionsList.length === 0) {
    verificationBody.innerHTML = '';
        const alert = document.createElement('div');
        alert.className = 'floating-alert warning';
        alert.style.position = 'static';
        alert.style.margin = '48px auto';
        alert.style.animation = 'none';
        alert.innerHTML = `
            <i class="fas fa-exclamation-triangle"></i>
            <span>Aucune vÃ©rification n'est dÃ©finie pour cette Ã©tape.<br>Veuillez vÃ©rifier la feuille <b>'Verifications'</b> du fichier de configuration.</span>
        `;
        verificationBody.appendChild(alert);
        
        // DÃ©terminer si c'est la derniÃ¨re vÃ©rification de la ronde avec logique amÃ©liorÃ©e
        let isLastVerif = false;
        if (etapesData.length > 0) {
            const lastEtapeNum = etapesData[etapesData.length - 1].numero;
            
            // Si on a des vÃ©rifications dÃ©finies dans Excel
            if (verificationsParEtape[lastEtapeNum]) {
                const lastEtapeVerifs = verificationsParEtape[lastEtapeNum] || {};
                const lastVerifNums = Object.keys(lastEtapeVerifs).map(Number).sort((a, b) => a - b);
                const lastVerifNum = lastVerifNums.length > 0 ? lastVerifNums[lastVerifNums.length - 1] : 1;
                isLastVerif = (etapeNumero === lastEtapeNum && (verifNumero + 1) === lastVerifNum);
            } else {
                // Si pas de vÃ©rifications Excel dÃ©finies, utiliser la logique par dÃ©faut (5 vÃ©rifications par Ã©tape)
                const defaultVerifPerEtape = 5;
                isLastVerif = (etapeNumero === lastEtapeNum && verifNumero === (defaultVerifPerEtape - 1));
            }
        }
        
        const btn = document.createElement('button');
        btn.className = 'save-btn';
        btn.style.margin = '32px auto 0 auto';
        btn.style.display = 'block';
        if (isLastVerif) {
            btn.innerHTML = '<i class="fas fa-flag-checkered"></i> Aller Ã  la synthÃ¨se';
            btn.style.backgroundColor = '#27ae60';
            btn.style.color = 'white';
            btn.style.fontWeight = 'bold';
            btn.onclick = () => { 
                console.log('ðŸŽ¯ Passage SPA vers synthÃ¨se/rapport');
                // Sauvegarder la fin de ronde avant de rediriger
                try {
                    const rondes = JSON.parse(localStorage.getItem('rondes') || '[]');
                    let ronde = rondes.find(r => r.id === rondeId);
                    if (ronde) {
                        ronde.heureFin = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
                        ronde.dateFin = getLocalDateTime();
                        ronde.statut = 'terminee';
                        ronde.progression = 100;
                        localStorage.setItem('rondes', JSON.stringify(rondes));
                        console.log('ðŸŽ‰ Ronde terminÃ©e et sauvegardÃ©e depuis contenu dynamique:', ronde);
                    }
                } catch (error) {
                    console.error('Erreur lors de la sauvegarde de fin de ronde:', error);
                }
                const now = new Date();
                const heureFin = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
                localStorage.setItem('rondeHeureFin', heureFin);
                if (typeof showRapportView === 'function') {
                    console.log('[DEBUG] Tentative de sauvegarde du backup du store Ã  la fin de la ronde');
                    // Sauvegarde du store dans le localStorage pour restauration rapide du rapport (exportForRapport)
                    if (window.rondeStore && window.rondeStore.exportForRapport) {
                        try {
                            const backup = window.rondeStore.exportForRapport(rondeId);
                            console.log('[DEBUG] Backup exportForRapport Ã  sauvegarder :', backup);
                            localStorage.setItem('rondeStoreBackup', JSON.stringify(backup));
                            console.log('[SPA] Backup du store (exportForRapport) sauvegardÃ© dans le localStorage');
                        } catch (e) {
                            console.warn('[SPA] Ã‰chec de la sauvegarde du backup du store (exportForRapport):', e);
                        }
                    } else {
                        console.error('[DEBUG] window.rondeStore ou exportForRapport non disponible au moment de la sauvegarde !');
                    }
                    showRapportView(); // SPA : affiche la vue rapport instantanÃ©ment
                } else {
                    window.location.href = 'rapport_ronde.html'; // fallback legacy
                }
            };
        } else {
            btn.innerHTML = '<i class="fas fa-forward"></i> Passer Ã  la vÃ©rification suivante';
            btn.onclick = () => { allerVerificationSuivante(); };
        }
        verificationBody.appendChild(btn);
        return false;
    }

    verificationBody.innerHTML = '';

    // Une seule section "Questions" avec toutes les questions dans l'ordre du fichier Excel
    const toutesQuestions = currentVerif.questionsList.sort((a, b) => a.numero - b.numero);
    
    console.log('Questions dans l\'ordre du fichier Excel:', toutesQuestions.map(q => ({
        numero: q.numero,
        titre: q.titre,
        type: q.type
    })));

    // SECTION UNIQUE : Toutes les questions dans l'ordre
    if (toutesQuestions.length > 0) {
        const sectionChoix = document.createElement('div');
        sectionChoix.className = 'verification-section equipment-states';
        sectionChoix.innerHTML = `
            <div class="section-header">
                <h3 class="section-title">Questions</h3>
        </div>
    `;
        const grid = document.createElement('div');
        grid.className = 'equipment-grid';
        toutesQuestions.forEach((question, idx) => {
            // Couleurs uniformes selon le type de question
            let colorClass = '';
            if (question.type === 'choix') {
                colorClass = 'blue-item'; // Bleu pour les questions Ã  choix
            } else if (question.type === 'mesure') {
                colorClass = 'green-item'; // Vert pour les questions de mesure
            } else if (question.type === 'commentaire') {
                colorClass = 'orange-item'; // Orange pour les commentaires
            }
            
            const section = document.createElement('div');
            section.className = `equipment-item ${colorClass}`;
            section.setAttribute('data-question-numero', question.numero);
            section.setAttribute('data-question-type', question.type);
            
            // GÃ©nÃ©rer le contenu selon le type de question
            let sectionContent = '';
            
            if (question.type === 'choix') {
                // Question Ã  choix multiples
                const dataQuestionValue = `choix-${question.numero}`;
                sectionContent = `
                    <div class="equipment-title">
                        <div class="equipment-icon"><i class="fas fa-list-ul"></i></div>
                        ${question.titre || `Question ${question.numero}`}
                    </div>
                    <div class="radio-group">
                        ${
                        (question.options.choix || []).map((choix, cidx) => `
                            <div class="radio-option">
                                <input type="radio" name="dynamic-choice-${question.numero}" value="${choix}" id="choice-${question.numero}-${cidx}" data-question="${dataQuestionValue}" data-question-numero="${question.numero}">
                                <label for="choice-${question.numero}-${cidx}">${choix}</label>
                            </div>
                            `).join('')
                        }
                    </div>
                `;
            } else if (question.type === 'mesure') {
                // Question de mesure
                const dataQuestionValue = `mesure-${question.numero}`;
                sectionContent = `
                    <div class="equipment-title">
                        <div class="equipment-icon"><i class="fas fa-chart-line"></i></div>
                        ${question.titre || `Question ${question.numero}`}
                    </div>
                    <div class="level-input-group">
                        <input type="number" id="dynamic-measure-${question.numero}" class="level-input dynamic-input" placeholder="0" data-question="${dataQuestionValue}" data-question-numero="${question.numero}">
                        <span class="level-unit">${question.options.unite || ''}</span>
                    </div>
                `;
            } else if (question.type === 'commentaire') {
                // Question de commentaire
                const dataQuestionValue = `commentaire-${question.numero}`;
                sectionContent = `
                    <div class="equipment-title">
                        <div class="equipment-icon"><i class="fas fa-comment"></i></div>
                        ${question.titre || `Question ${question.numero}`}
                    </div>
                    <div class="comment-input-group">
                        <textarea id="dynamic-comment-${question.numero}" class="comment-input dynamic-input" placeholder="Saisir une observation..." rows="2" data-question="${dataQuestionValue}" data-question-numero="${question.numero}"></textarea>
                    </div>
                `;
            }
            
            section.innerHTML = sectionContent;
            grid.appendChild(section);
        });

        // Ajouter les Ã©vÃ©nements pour tous les inputs de la grille unifiÃ©e
        grid.querySelectorAll('input, textarea').forEach(input => {
            // GÃ©rer les Ã©vÃ©nements diffÃ©remment selon le type
            const eventType = input.type === 'radio' ? 'change' : 'input';
            
            input.addEventListener(eventType, (e) => {
                const questionId = e.target.getAttribute('data-question');
                if (!verificationActuelle.dynamicAnswers) verificationActuelle.dynamicAnswers = {};
                verificationActuelle.dynamicAnswers[questionId] = {
                    type: input.tagName === 'INPUT' ? (input.type === 'radio' ? 'choix' : 'mesure') : 'commentaire',
                    valeur: input.value
                };
                console.log('RÃ©ponse dynamique mise Ã  jour:', verificationActuelle.dynamicAnswers);
                
                // Mettre Ã  jour l'apparence de la question rÃ©pondue
                const questionContainer = e.target.closest('.equipment-item');
                if (questionContainer) {
                    let hasAnswer = false;
                    
                    // VÃ©rifier selon le type de question
                    if (input.type === 'radio') {
                        // Pour les radios, vÃ©rifier si au moins un radio du groupe est cochÃ©
                        const radios = questionContainer.querySelectorAll('input[type="radio"]');
                        hasAnswer = Array.from(radios).some(radio => radio.checked);
                    } else {
                        // Pour les autres inputs, vÃ©rifier si la valeur n'est pas vide
                        hasAnswer = e.target.value.trim() !== '';
                    }
                    
                    if (hasAnswer) {
                        questionContainer.classList.add('question-answered');
                    } else {
                        questionContainer.classList.remove('question-answered');
                    }
                }
                
                // Mettre Ã  jour le compteur en temps rÃ©el
                updateQuestionCounter();
            });
            
            // Afficher l'heure de saisie pour les inputs numÃ©riques
            if (input.type === 'number') {
            input.addEventListener('blur', (e) => {
                let heure = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                let heureId = e.target.id + '-heure';
                let parent = e.target.parentNode;
                let unitSpan = parent.querySelector('.level-unit');
                let heureElem = document.getElementById(heureId);
                if (!heureElem) {
                    heureElem = document.createElement('div');
                    heureElem.id = heureId;
                    heureElem.style.fontSize = '11px';
                    heureElem.style.color = '#888';
                    heureElem.style.marginTop = '2px';
                    if (unitSpan && unitSpan.nextSibling) {
                        parent.insertBefore(heureElem, unitSpan.nextSibling);
                    } else if (unitSpan) {
                        parent.appendChild(heureElem);
                    }
                }
                heureElem.textContent = 'ðŸ•’ ' + heure;
            });
            }
        });
        
        sectionChoix.appendChild(grid);
        verificationBody.appendChild(sectionChoix);
    }

    // Ajouter la section observations globale
    const observationsSection = document.createElement('div');
    observationsSection.className = 'verification-section observations-section';
    observationsSection.innerHTML = `
        <div class="section-content">
            <h3 class="section-title">
                <i class="fas fa-edit"></i>
                Observations gÃ©nÃ©rales
            </h3>
            <textarea id="observationText" class="observations-textarea" placeholder="Observations complÃ©mentaires (optionnel)"></textarea>
            <div class="observations-buttons">
                <button class="obs-btn" id="takePhotoBtn">
                    <i class="fas fa-camera"></i>
                    Photo
            </button>
                <button class="obs-btn" id="attachImageBtn">
                    <i class="fas fa-image"></i>
                    Joindre une image
            </button>
                <button class="obs-btn" id="seeAnnexesBtn">
                    <i class="fas fa-file-alt"></i>
                    Annexes
            </button>
            </div>
        </div>
    `;
    verificationBody.appendChild(observationsSection);

    // RÃ©initialiser les Ã©vÃ©nements pour les nouveaux Ã©lÃ©ments
    initializeDynamicFormEvents();
    // Ajout pour activer les boutons photo/image
    initCameraEvents();
    // Ajouter le compteur de questions au titre
    updateQuestionCounter();
    
    // Initialiser l'Ã©tat des questions dÃ©jÃ  rÃ©pondues (avec dÃ©lai pour laisser le temps au chargement)
    setTimeout(() => {
        initializeQuestionStates();
        updateQuestionCounter(); // Mettre Ã  jour le compteur aprÃ¨s initialisation
    }, 100);
    
    return true;
}

// Fonction pour mettre Ã  jour le compteur de questions rÃ©pondues
function updateQuestionCounter() {
    const verificationTitle = document.getElementById('verificationTitle');
    if (!verificationTitle) return;
    
    // Compter le total de questions
    const totalQuestions = document.querySelectorAll('.equipment-item[data-question-numero]').length;
    
    // Compter les questions rÃ©pondues
    let questionsRepondues = 0;
    document.querySelectorAll('.equipment-item[data-question-numero]').forEach(item => {
        let hasAnswer = false;
        
        // VÃ©rifier les radios
        const radios = item.querySelectorAll('input[type="radio"]');
        if (radios.length > 0) {
            hasAnswer = Array.from(radios).some(radio => radio.checked);
        }
        
        // VÃ©rifier les inputs numÃ©riques
        if (!hasAnswer) {
            const numberInputs = item.querySelectorAll('input[type="number"]');
            hasAnswer = Array.from(numberInputs).some(input => input.value.trim() !== '');
        }
        
        // VÃ©rifier les textareas
        if (!hasAnswer) {
            const textareas = item.querySelectorAll('textarea');
            hasAnswer = Array.from(textareas).some(textarea => textarea.value.trim() !== '');
        }
        
        if (hasAnswer) {
            questionsRepondues++;
        }
    });
    
    // Mettre Ã  jour le titre avec le compteur
    const baseTitle = `VÃ©rification ${verifNumero + 1}`;
    verificationTitle.textContent = `${baseTitle} (${questionsRepondues}/${totalQuestions} questions)`;
}

// Fonction pour initialiser l'Ã©tat des questions dÃ©jÃ  rÃ©pondues
function initializeQuestionStates() {
    document.querySelectorAll('.equipment-item[data-question-numero]').forEach(item => {
        let hasAnswer = false;
        
        // VÃ©rifier les radios
        const radios = item.querySelectorAll('input[type="radio"]');
        if (radios.length > 0) {
            hasAnswer = Array.from(radios).some(radio => radio.checked);
        }
        
        // VÃ©rifier les inputs numÃ©riques
        if (!hasAnswer) {
            const numberInputs = item.querySelectorAll('input[type="number"]');
            hasAnswer = Array.from(numberInputs).some(input => input.value.trim() !== '');
        }
        
        // VÃ©rifier les textareas
        if (!hasAnswer) {
            const textareas = item.querySelectorAll('textarea');
            hasAnswer = Array.from(textareas).some(textarea => textarea.value.trim() !== '');
        }
        
        // Appliquer le style si la question est rÃ©pondue
        if (hasAnswer) {
            item.classList.add('question-answered');
        } else {
            item.classList.remove('question-answered');
        }
    });
}

// Fonction pour initialiser les Ã©vÃ©nements des Ã©lÃ©ments dynamiques
function initializeDynamicFormEvents() {
    const verificationBody = document.querySelector('.verification-body');
    if (!verificationBody) return;

    verificationBody.addEventListener('input', (e) => {
        const target = e.target;
        
        // S'assurer qu'on interagit avec un champ de formulaire dynamique
        if (!target.matches('.dynamic-input, input[type="radio"]')) return;

        const questionElement = target.closest('.equipment-item');
        if (!questionElement) return;

        const questionNumero = questionElement.dataset.questionNumero;
        if (!questionNumero) {
            console.warn('Impossible de trouver le numÃ©ro de la question pour', target);
            return;
        }

        if (!verificationActuelle.dynamicAnswers) {
            verificationActuelle.dynamicAnswers = {};
        }

        let answer = {
            valeur: target.value,
            type: ''
        };

        if (target.type === 'radio') {
            answer.type = 'choix';
        } else if (target.matches('.level-input')) {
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
                console.log(`[DYNAMIC EVENT] Titre ajoutÃ© pour question ${questionNumero}: "${questionData.titre}"`);
            }
        }

        verificationActuelle.dynamicAnswers[questionNumero] = answer;
        console.log(`RÃ©ponse dynamique mise Ã  jour pour question ${questionNumero}:`, verificationActuelle.dynamicAnswers[questionNumero]);
    });
    }

function restaurerReponsesDynamiques() {
    console.log(`%c🔄 [RESTAURATION] ========================================`, 'color: green; font-weight: bold;');
    console.log('🔄 [RESTAURATION] verificationActuelle:', verificationActuelle);
    
    if (!verificationActuelle || !verificationActuelle.dynamicAnswers) {
        console.warn('%c⚠️ [RESTAURATION] AUCUNE RÉPONSE À RESTAURER !', 'color: orange; font-weight: bold;');
        return;
    }
    
    console.log('%c🔄 [RESTAURATION] Début restauration', 'color: green; font-weight: bold;');
    console.log('🔄 [RESTAURATION] Nombre de réponses:', Object.keys(verificationActuelle.dynamicAnswers).length);
    console.log('🔄 [RESTAURATION] Détail:', verificationActuelle.dynamicAnswers);
    
    let restoredCount = 0;
    let failedCount = 0;
        
            Object.entries(verificationActuelle.dynamicAnswers).forEach(([questionId, answer]) => {
        // Restaurer les inputs numÃ©riques
        if (answer.type === 'mesure') {
            const input = document.querySelector(`.dynamic-input[data-question="${questionId}"]`);
            if (input) {
                input.value = answer.valeur;
                restoredCount++;
                console.log(`✅ [RESTAURATION] Mesure: ${questionId} = ${answer.valeur}`);
                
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
                failedCount++;
                console.warn(`⚠️ [RESTAURATION] Input mesure non trouvé: ${questionId}`);
            }
        }
        // Restaurer les radios
        else if (answer.type === 'statut' || answer.type === 'choix') {
            const input = document.querySelector(`input[data-question="${questionId}"][value="${answer.valeur}"]`);
            if (input) {
                input.checked = true;
                restoredCount++;
                console.log(`✅ [RESTAURATION] Radio: ${questionId} = ${answer.valeur}`);
            } else {
                failedCount++;
                console.warn(`⚠️ [RESTAURATION] Radio non trouvé: ${questionId}`);
            }
        }
        // Restaurer les textareas
        else if (answer.type === 'commentaire') {
            const input = document.querySelector(`textarea.dynamic-input[data-question="${questionId}"]`);
            if (input) {
                input.value = answer.valeur;
                restoredCount++;
                console.log(`✅ [RESTAURATION] Commentaire: ${questionId}`);
            } else {
                failedCount++;
                console.warn(`⚠️ [RESTAURATION] Textarea non trouvé: ${questionId}`);
            }
        }
    });
    
    console.log(`%c✅ [RESTAURATION] Terminée: ${restoredCount} OK, ${failedCount} échecs`, 'color: green; font-weight: bold; font-size: 14px;');
    
    // Notification visuelle
    if (restoredCount > 0) {
        if (typeof showStatusMessage === 'function') {
            showStatusMessage(`✅ ${restoredCount} réponse(s) restaurée(s)`, 'success', 2000);
        }
    }
    
    // Initialiser les Ã©tats visuels aprÃ¨s restauration des valeurs
    setTimeout(() => {
        initializeQuestionStates();
        updateQuestionCounter();
        console.log('âœ… [RESTAURATION] Ã‰tats visuels mis Ã  jour aprÃ¨s restauration des rÃ©ponses dynamiques');
    }, 100);
}

function skipVerification() {
    if (!verificationActuelle) return;

    // RÃ©cupÃ©rer les observations, car c'est obligatoire pour skipper
    const observationText = document.getElementById('observationText');
    if (observationText) {
        verificationActuelle.observations = observationText.value;
    } else {
        // Fallback si l'Ã©lÃ©ment n'existe pas pour une raison quelconque
        verificationActuelle.observations = verificationActuelle.observations || "VÃ©rification sautÃ©e sans observations.";
    }
    
    verificationActuelle.status = 'Skip';
    
    // Appeler la nouvelle fonction de sauvegarde centralisÃ©e
    sauvegarderVerification();
    
    console.log(`[ACTION] VÃ©rification ${etapeNumero}-${verifNumero} marquÃ©e comme sautÃ©e.`);
}

// --- Gestion camÃ©ra/photo via getUserMedia ---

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
    // DÃ©marrer la camÃ©ra
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        .then(stream => {
            cameraStream = stream;
            cameraVideo.srcObject = stream;
            cameraVideo.play();
        })
        .catch(err => {
            showStatusMessage('Impossible d\'accÃ©der Ã  la camÃ©ra : ' + err, 'error');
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
            console.log('[PHOTO] Bouton "Joindre une image" cliquÃ©');
            attachImageInput.value = '';
            attachImageInput.click();
        });
        attachImageBtn.setAttribute('data-event-attached', 'true');
        
        if (!attachImageInput.hasAttribute('data-event-attached')) {
        attachImageInput.onchange = function (event) {
            if (attachImageInput.files && attachImageInput.files[0]) {
                    console.log('[PHOTO] Fichier sÃ©lectionnÃ©:', attachImageInput.files[0].name);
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
            
            // PROTECTION : Ã‰viter les clics multiples en dÃ©sactivant temporairement le bouton
            if (validatePhotoBtn.disabled) {
                console.log('[PHOTO VALIDATE] Bouton dÃ©jÃ  cliquÃ©, ignorer');
                return;
            }
            
            validatePhotoBtn.disabled = true;
            console.log('[PHOTO VALIDATE] Bouton cliquÃ©, dÃ©sactivation temporaire');
            
            savePhotoToVerification(capturedPhotoData || null);
            
            // Forcer la fermeture de la modale
            const cameraModal = document.getElementById('cameraModal');
            if (cameraModal) {
                cameraModal.style.display = 'none';
            }
            // ArrÃªter le flux vidÃ©o si besoin
            if (cameraStream) {
                cameraStream.getTracks().forEach(track => track.stop());
                cameraStream = null;
            }
            const cameraVideo = document.getElementById('cameraVideo');
            if (cameraVideo) {
                cameraVideo.srcObject = null;
            }
            
            console.log('[PHOTO VALIDATE] Modale camÃ©ra fermÃ©e aprÃ¨s validation');
            
            // RÃ©activer le bouton aprÃ¨s un dÃ©lai
            setTimeout(() => {
                validatePhotoBtn.disabled = false;
                console.log('[PHOTO VALIDATE] Bouton rÃ©activÃ©');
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

// PROTECTION : Variable globale pour Ã©viter les appels multiples
let savePhotoInProgress = false;

// === NOUVELLES FONCTIONS D'OPTIMISATION DES IMAGES ===

/**
 * Compresse une image via Canvas avec qualitÃ© et taille configurables
 * @param {string} dataUrl - Image en base64 
 * @param {number} maxWidth - Largeur max (dÃ©faut 1024px)
 * @param {number} quality - QualitÃ© 0-1 (dÃ©faut 0.7)
 * @returns {Promise<string>} Image compressÃ©e en base64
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
            
            // Dessiner l'image redimensionnÃ©e
            ctx.drawImage(img, 0, 0, width, height);
            
            // Convertir en base64 avec compression
            const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
            console.log(`[IMAGE COMPRESS] ${img.width}x${img.height} â†’ ${width}x${height}, qualitÃ© ${quality}`);
            resolve(compressedDataUrl);
        };
        img.src = dataUrl;
    });
}

/**
 * Sauvegarde instantanÃ©e locale + affichage + upload arriÃ¨re-plan
 * @param {string} dataUrl - Image compressÃ©e en base64
 */
async function savePhotoOptimized(dataUrl) {
    if (savePhotoInProgress) {
        console.log('[PHOTO SAVE] Sauvegarde dÃ©jÃ  en cours, ignorer');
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
        console.log('[PHOTO SAVE] DÃ©but sauvegarde optimisÃ©e');
        
        // 1. COMPRESSION IMMÃ‰DIATE
        const startCompress = performance.now();
        const compressedDataUrl = await compressImage(dataUrl, 1024, 0.7);
        const compressTime = Math.round(performance.now() - startCompress);
        console.log(`[PHOTO SAVE] Compression terminÃ©e en ${compressTime}ms`);
        
        // 2. SAUVEGARDE LOCALE INSTANTANÃ‰E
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
        
        // 3. AJOUT IMMÃ‰DIAT Ã€ L'INTERFACE (file:// path)
        const fileUrl = `file://${localResult.filePath.replace(/\\/g, '/')}`;
        
        // Ã‰viter doublons
        if (!verificationActuelle.photos.some(p => p.includes(localResult.filename))) {
            verificationActuelle.photos.push(fileUrl);
            console.log(`[PHOTO SAVE] Photo ajoutÃ©e: ${verificationActuelle.photos.length} photos`);
        }
        
        // 4. AFFICHAGE INSTANTANÃ‰ AVEC SPINNER
        await afficherMiniaturePhotoOptimized(fileUrl, localResult.filename, true); // true = uploading
        sauvegarderVerification();
        
        // 5. UPLOAD MINIO EN ARRIÃˆRE-PLAN (non-bloquant)
        uploadToMinioBackground(localResult.filePath, localResult.filename);
        
        showStatusMessage('Photo ajoutÃ©e instantanÃ©ment !', 'success');
        
    } catch (error) {
        console.error('[PHOTO SAVE] Erreur optimisÃ©e:', error);
        showStatusMessage(`Erreur: ${error.message}`, 'error');
    } finally {
        savePhotoInProgress = false;
    }
}

/**
 * Upload vers MinIO en arriÃ¨re-plan sans bloquer l'UI
 * @param {string} filePath - Chemin local du fichier
 * @param {string} filename - Nom du fichier pour identification UI
 */
async function uploadToMinioBackground(filePath, filename) {
    try {
        console.log(`[MINIO UPLOAD] DÃ©but upload arriÃ¨re-plan: ${filename}`);
        
        const result = await ipcRenderer.invoke('upload-image-minio', {
            filePath: filePath,
            rondeId: rondeId
        });
        
        if (result && result.success) {
            console.log(`[MINIO UPLOAD] SuccÃ¨s: ${filename}`);
            // Mettre Ã  jour l'UI pour retirer le spinner
            updatePhotoUploadStatus(filename, true);
            } else {
            console.error(`[MINIO UPLOAD] Ã‰chec: ${filename}`, result?.error);
            updatePhotoUploadStatus(filename, false);
            }
        
        } catch (error) {
        console.error(`[MINIO UPLOAD] Erreur: ${filename}`, error);
        updatePhotoUploadStatus(filename, false);
    }
}

/**
 * Met Ã  jour le statut d'upload d'une photo (spinner â†’ succÃ¨s/erreur)
 * @param {string} filename - Nom du fichier Ã  mettre Ã  jour
 * @param {boolean} success - SuccÃ¨s ou Ã©chec de l'upload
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
            
            // Ajouter l'icÃ´ne de statut
            const icon = document.createElement('div');
            icon.className = 'upload-status';
            icon.style.cssText = 'position: absolute; bottom: 5px; left: 5px; width: 16px; height: 16px; display: flex; align-items: center; justify-content: center; border-radius: 50%; font-size: 10px;';
            
            if (success) {
                icon.style.background = 'rgba(34, 197, 94, 0.9)';
                icon.style.color = 'white';
                icon.innerHTML = '<i class="fas fa-check"></i>';
                icon.title = 'SynchronisÃ© avec le serveur';
            } else {
                icon.style.background = 'rgba(239, 68, 68, 0.9)';
                icon.style.color = 'white';
                icon.innerHTML = '<i class="fas fa-exclamation"></i>';
                icon.title = 'Erreur de synchronisation';
            }
            
            wrapper.appendChild(icon);
            console.log(`[PHOTO STATUS] Statut mis Ã  jour pour ${filename}: ${success ? 'succÃ¨s' : 'Ã©chec'}`);
            break;
        }
    }
}

/**
 * Affichage optimisÃ© des miniatures avec spinner de synchronisation
 * @param {string} imageUrl - URL de l'image (file:// ou data:)
 * @param {string} filename - Nom du fichier pour tracking
 * @param {boolean} uploading - Si l'upload est en cours
 */
async function afficherMiniaturePhotoOptimized(imageUrl, filename, uploading = false) {
    const obsSection = document.querySelector('.observations-section .section-content');
    if (!obsSection) return;

    let miniatureBlock = obsSection.querySelector('.photo-miniature-block');
    if (!miniatureBlock) {
        miniatureBlock = document.createElement('div');
        miniatureBlock.className = 'photo-miniature-block';
        miniatureBlock.style.cssText = 'display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px;';
        obsSection.appendChild(miniatureBlock);
    }
    
    // CrÃ©er la miniature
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
        console.log(`[PHOTO] Photo supprimÃ©e: ${filename}`);
    });
    
    // Spinner d'upload si nÃ©cessaire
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
    
    console.log(`[PHOTO] Miniature optimisÃ©e ajoutÃ©e: ${filename}`);
}

async function savePhotoToVerification(dataUrl) {
    // REDIRECTION VERS LA VERSION OPTIMISÃ‰E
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
    
    // Utiliser la nouvelle version optimisÃ©e pour l'ajout
    await savePhotoOptimized(dataUrl);
}

async function afficherMiniaturePhoto() {
    const obsSection = document.querySelector('.observations-section .section-content');
    if (!obsSection) return;

    // CORRECTION : Supprimer COMPLÃˆTEMENT le bloc existant pour Ã©viter les doublons
    const existingBlock = obsSection.querySelector('.photo-miniature-block');
    if (existingBlock) {
        existingBlock.remove();
    }
    
    // PROTECTION : Ã‰viter les appels simultanÃ©s avec une variable globale
    if (window.photoDisplayInProgress) {
        console.log('[PHOTO] Affichage dÃ©jÃ  en cours, Ã©vite le doublon');
        return;
    }
    window.photoDisplayInProgress = true;
    
    const photosToShow = verificationActuelle ? verificationActuelle.photos || [] : [];
    if (!Array.isArray(photosToShow) || photosToShow.length === 0) {
        console.log('[PHOTO] Aucune photo Ã  afficher');
        window.photoDisplayInProgress = false;
        return;
    }

    console.log(`[PHOTO] Affichage de ${photosToShow.length} photo(s)`);
    
    // CrÃ©er le nouveau bloc miniatures
    const miniatureBlock = document.createElement('div');
    miniatureBlock.className = 'photo-miniature-block';
    miniatureBlock.style.cssText = 'display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px;';
    
    // Traitement sÃ©quentiel pour Ã©viter les doublons
    for (let i = 0; i < photosToShow.length; i++) {
        const photoPath = photosToShow[i];
        if (typeof photoPath !== 'string' || !photoPath) {
            console.log(`[PHOTO DEBUG] Chemin invalide Ã  l'index ${i}:`, photoPath);
            continue;
        }
        
        console.log(`[PHOTO DEBUG] Tentative chargement photo ${i + 1}: ${photoPath}`);
        
        try {
            // CORRECTION : Enlever le prÃ©fixe file:// si prÃ©sent
            let cleanPath = photoPath;
            if (photoPath.startsWith('file://')) {
                cleanPath = photoPath.replace('file://', '').replace(/\//g, '\\');
                console.log(`[PHOTO DEBUG] Conversion file:// â†’ ${cleanPath}`);
            }
            
            const dataUrl = await ipcRenderer.invoke('get-photo-data-url', cleanPath);
            console.log(`[PHOTO DEBUG] RÃ©sultat get-photo-data-url pour ${cleanPath}:`, dataUrl ? 'OK' : 'FAILED');
            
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
                    // Attendre un peu pour Ã©viter les conflits
                    setTimeout(async () => {
                    await afficherMiniaturePhoto();
                    sauvegarderVerification();
                    }, 100);
        });
        
        wrapper.appendChild(img);
        wrapper.appendChild(delBtn);
        miniatureBlock.appendChild(wrapper);
                
                console.log(`[PHOTO] Miniature ${i + 1} ajoutÃ©e`);
            }
        } catch (error) {
            console.error(`Erreur lors de l'affichage de la miniature ${i + 1} pour ${photoPath}:`, error);
        }
    }
    
    // Ajouter le bloc au DOM seulement Ã  la fin
    obsSection.appendChild(miniatureBlock);
    
    // LibÃ©rer le verrou
    window.photoDisplayInProgress = false;
    console.log(`[PHOTO] Affichage terminÃ© : ${miniatureBlock.children.length} miniature(s) crÃ©Ã©e(s)`);
}// Sauvegarde automatique de la vÃ©rification en cours lors de la fermeture ou du rechargement de la page
window.onbeforeunload = () => {
    sauvegarderVerification();
};

// === NOUVELLES FONCTIONS D'OPTIMISATION DES IMAGES ===

/**
 * Compresse une image via Canvas avec qualitÃ© et taille configurables
 * @param {string} dataUrl - Image en base64 
 * @param {number} maxWidth - Largeur max (dÃ©faut 1024px)
 * @param {number} quality - QualitÃ© 0-1 (dÃ©faut 0.7)
 * @returns {Promise<string>} Image compressÃ©e en base64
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
            
            // Dessiner l'image redimensionnÃ©e
            ctx.drawImage(img, 0, 0, width, height);
            
            // Convertir en base64 avec compression
            const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
            console.log(`[IMAGE COMPRESS] ${img.width}x${img.height} â†’ ${width}x${height}, qualitÃ© ${quality}`);
            resolve(compressedDataUrl);
        };
        img.src = dataUrl;
    });
}

/**
 * Sauvegarde instantanÃ©e locale + affichage + upload arriÃ¨re-plan
 * @param {string} dataUrl - Image compressÃ©e en base64
 */
async function savePhotoOptimized(dataUrl) {
    if (savePhotoInProgress) {
        console.log('[PHOTO SAVE] Sauvegarde dÃ©jÃ  en cours, ignorer');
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
        console.log('[PHOTO SAVE] DÃ©but sauvegarde optimisÃ©e');
        
        // 1. COMPRESSION IMMÃ‰DIATE
        const startCompress = performance.now();
        const compressedDataUrl = await compressImage(dataUrl, 1024, 0.7);
        const compressTime = Math.round(performance.now() - startCompress);
        console.log(`[PHOTO SAVE] Compression terminÃ©e en ${compressTime}ms`);
        
        // 2. SAUVEGARDE LOCALE INSTANTANÃ‰E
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
        
        // 3. AJOUT IMMÃ‰DIAT Ã€ L'INTERFACE (file:// path)
        const fileUrl = `file://${localResult.filePath.replace(/\\/g, '/')}`;
        
        // Ã‰viter doublons
        if (!verificationActuelle.photos.some(p => p.includes(localResult.filename))) {
            verificationActuelle.photos.push(fileUrl);
            console.log(`[PHOTO SAVE] Photo ajoutÃ©e: ${verificationActuelle.photos.length} photos`);
        }
        
        // 4. AFFICHAGE INSTANTANÃ‰ AVEC SPINNER
        await afficherMiniaturePhotoOptimized(fileUrl, localResult.filename, true); // true = uploading
        sauvegarderVerification();
        
        // 5. UPLOAD MINIO EN ARRIÃˆRE-PLAN (non-bloquant)
        uploadToMinioBackground(localResult.filePath, localResult.filename);
        
        showStatusMessage('Photo ajoutÃ©e instantanÃ©ment !', 'success');
        
    } catch (error) {
        console.error('[PHOTO SAVE] Erreur optimisÃ©e:', error);
        showStatusMessage(`Erreur: ${error.message}`, 'error');
    } finally {
        savePhotoInProgress = false;
    }
}

/**
 * Upload vers MinIO en arriÃ¨re-plan sans bloquer l'UI
 * @param {string} filePath - Chemin local du fichier
 * @param {string} filename - Nom du fichier pour identification UI
 */
async function uploadToMinioBackground(filePath, filename) {
    try {
        console.log(`[MINIO UPLOAD] DÃ©but upload arriÃ¨re-plan: ${filename}`);
        
        const result = await ipcRenderer.invoke('upload-image-minio', {
            filePath: filePath,
            rondeId: rondeId
        });
        
        if (result && result.success) {
            console.log(`[MINIO UPLOAD] SuccÃ¨s: ${filename}`);
            // Mettre Ã  jour l'UI pour retirer le spinner
            updatePhotoUploadStatus(filename, true);
        } else {
            console.error(`[MINIO UPLOAD] Ã‰chec: ${filename}`, result?.error);
            updatePhotoUploadStatus(filename, false);
        }
        
    } catch (error) {
        console.error(`[MINIO UPLOAD] Erreur: ${filename}`, error);
        updatePhotoUploadStatus(filename, false);
    }
}

/**
 * Met Ã  jour le statut d'upload d'une photo (spinner â†’ succÃ¨s/erreur)
 * @param {string} filename - Nom du fichier Ã  mettre Ã  jour
 * @param {boolean} success - SuccÃ¨s ou Ã©chec de l'upload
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
            
            // Ajouter l'icÃ´ne de statut
            const icon = document.createElement('div');
            icon.className = 'upload-status';
            icon.style.cssText = 'position: absolute; bottom: 5px; left: 5px; width: 16px; height: 16px; display: flex; align-items: center; justify-content: center; border-radius: 50%; font-size: 10px;';
            
            if (success) {
                icon.style.background = 'rgba(34, 197, 94, 0.9)';
                icon.style.color = 'white';
                icon.innerHTML = '<i class="fas fa-check"></i>';
                icon.title = 'SynchronisÃ© avec le serveur';
            } else {
                icon.style.background = 'rgba(239, 68, 68, 0.9)';
                icon.style.color = 'white';
                icon.innerHTML = '<i class="fas fa-exclamation"></i>';
                icon.title = 'Erreur de synchronisation';
            }
            
            wrapper.appendChild(icon);
            console.log(`[PHOTO STATUS] Statut mis Ã  jour pour ${filename}: ${success ? 'succÃ¨s' : 'Ã©chec'}`);
            break;
        }
    }
}

/**
 * Affichage optimisÃ© des miniatures avec spinner de synchronisation
 * @param {string} imageUrl - URL de l'image (file:// ou data:)
 * @param {string} filename - Nom du fichier pour tracking
 * @param {boolean} uploading - Si l'upload est en cours
 */
async function afficherMiniaturePhotoOptimized(imageUrl, filename, uploading = false) {
    const obsSection = document.querySelector('.observations-section .section-content');
    if (!obsSection) return;
    
    let miniatureBlock = obsSection.querySelector('.photo-miniature-block');
    if (!miniatureBlock) {
        miniatureBlock = document.createElement('div');
        miniatureBlock.className = 'photo-miniature-block';
        miniatureBlock.style.cssText = 'display: flex; flex-wrap: wrap; gap: 10px; margin-top: 10px;';
        obsSection.appendChild(miniatureBlock);
    }
    
    // CrÃ©er la miniature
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
        console.log(`[PHOTO] Photo supprimÃ©e: ${filename}`);
    });
    
    // Spinner d'upload si nÃ©cessaire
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
    
    console.log(`[PHOTO] Miniature optimisÃ©e ajoutÃ©e: ${filename}`);
}

// === MODIFICATION DE LA FONCTION EXISTANTE ===

async function savePhotoToVerification(dataUrl) {
    // REDIRECTION VERS LA VERSION OPTIMISÃ‰E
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
    
    // Utiliser la nouvelle version optimisÃ©e pour l'ajout
    await savePhotoOptimized(dataUrl);
}

// Initialisation robuste des Ã©tapes pour la page de vÃ©rification
if (window.rondeStore && typeof window.rondeStore.getEtapes === 'function' && window.rondeStore.isReady && window.rondeStore.isReady()) {
    etapesData = window.rondeStore.getEtapes();
    console.log('[DEBUG VERIF] etapesData chargÃ© depuis store (optimisÃ©) =', etapesData);
    if (!etapesData || etapesData.length === 0) {
        console.error('[ERREUR VERIF] Le store est prÃªt mais aucune Ã©tape n\'a Ã©tÃ© trouvÃ©e.');
        const stepsList = document.querySelector('.steps-list');
        if (stepsList) {
            stepsList.innerHTML = '<div style="color:red;padding:12px;">Erreur : aucune Ã©tape trouvÃ©e dans le store. Veuillez relancer la ronde.</div>';
        }
    }
} else {
    console.error('[ERREUR VERIF] Le store centralisÃ© n\'est pas prÃªt ou absent. Impossible de charger les Ã©tapes.');
    const stepsList = document.querySelector('.steps-list');
    if (stepsList) {
        stepsList.innerHTML = '<div style="color:red;padding:12px;">Erreur : store non initialisÃ©. Veuillez relancer la ronde.</div>';
    }
}

/**
 * Sauvegarde les mesures avec key_column en base de donnÃ©es
 */
async function sauvegarderMesuresEnBase() {
    try {
        console.log('ðŸ” [DEBUG] DÃ©but sauvegarderMesuresEnBase() - SAUVEGARDE DÃ‰SACTIVÃ‰E POUR Ã‰VITER LES DOUBLONS');
        console.log('ðŸ” [DEBUG] Les mesures seront sauvegardÃ©es uniquement Ã  la fin de la ronde');
        
        // DÃ‰SACTIVÃ‰ : La sauvegarde des mesures est maintenant faite uniquement Ã  la fin de la ronde
        // pour Ã©viter les doublons. Cette fonction ne fait plus rien.
        
    } catch (error) {
        console.error('âŒ [BDD] Erreur lors de la sauvegarde des mesures:', error);
    }
}

/**
 * VÃ©rifie si toutes les vÃ©rifications de la ronde sont terminÃ©es
 * @returns {boolean} true si toutes les vÃ©rifications sont terminÃ©es
 */
function toutesVerificationsTerminees() {
    try {
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId];
        
        if (!rondeVerifications) {
            return false;
        }
        
        // Parcourir toutes les Ã©tapes et vÃ©rifications
        for (const [etapeKey, etapeVerifs] of Object.entries(rondeVerifications)) {
            for (const [verifKey, verifData] of Object.entries(etapeVerifs)) {
                if (!verifData.status || (verifData.status !== 'completed' && verifData.status !== 'skipped')) {
                    return false;
                }
            }
        }
        
        return true;
    } catch (error) {
        console.error('Erreur lors de la vÃ©rification de l\'Ã©tat des vÃ©rifications:', error);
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
        
        // Parcourir toutes les Ã©tapes et vÃ©rifications
        for (const [etapeKey, etapeVerifs] of Object.entries(rondeVerifications)) {
            for (const [verifKey, verifData] of Object.entries(etapeVerifs)) {
                if (verifData.dynamicAnswers) {
                    // Parcourir les rÃ©ponses dynamiques
                    for (const [questionId, reponse] of Object.entries(verifData.dynamicAnswers)) {
                        // Chercher la question correspondante dans les donnÃ©es Excel
                        const etapeNum = parseInt(etapeKey);
                        const verifNum = parseInt(verifKey);
                        
                        if (verificationsParEtape[etapeNum] && verificationsParEtape[etapeNum][verifNum]) {
                            const verification = verificationsParEtape[etapeNum][verifNum];
                            const question = verification.questionsList.find(q => q.numero == questionId);
                            
                                                            if (question && question.type === 'mesure') {
                                // Fonction pour formater la date en franÃ§ais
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
                                // RÃ©cupÃ©rer l'unitÃ© depuis la configuration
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
                        // Pour les mesures classiques, on peut ajouter un mapping si nÃ©cessaire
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
 * DÃ‰SACTIVÃ‰ : Les mesures sont maintenant sauvegardÃ©es uniquement dans le rapport final
 * pour Ã©viter les doublons
 */
async function sauvegarderToutesMesuresEnFinDeRonde() {
    try {
        console.log('ðŸ’¾ [MESURES FINALES] SAUVEGARDE DÃ‰SACTIVÃ‰E - Les mesures seront sauvegardÃ©es uniquement dans le rapport final');
        console.log('ðŸ’¾ [MESURES FINALES] Cette fonction ne fait plus rien pour Ã©viter les doublons');
        
        // DÃ‰SACTIVÃ‰ : La sauvegarde des mesures est maintenant faite uniquement dans le rapport final
        // pour Ã©viter les doublons. Cette fonction ne fait plus rien.
        
                            } catch (error) {
        console.error('ðŸ’¾ [MESURES FINALES] Erreur:', error);
    }
}

console.log('[DEBUG] JS verification.js chargÃ©');

/**
 * RÃ©cupÃ¨re l'ID numÃ©rique de la ronde Ã  partir de son ID lisible
 * @param {string} idLisible - ID lisible de la ronde (ex: "A-0226")
 * @returns {Promise<number|null>} ID numÃ©rique de la ronde ou null si non trouvÃ©
 */
async function getNumericRondeId(idLisible) {
    try {
        // Nettoyer l'ID avant de l'envoyer
        const cleanId = cleanRondeId(idLisible);
        console.log(`ðŸ§¹ [DEBUG] Recherche ID numÃ©rique pour ID nettoyÃ©: "${cleanId}"`);
        
        if (window.electronAPI && window.electronAPI.getRondeIdFromLisible) {
            const numericId = await window.electronAPI.getRondeIdFromLisible(cleanId);
            console.log(`ðŸ” [DEBUG] ID numÃ©rique rÃ©cupÃ©rÃ© pour ${cleanId}: ${numericId}`);
            return numericId;
        } else {
            console.warn('ðŸ” [DEBUG] API getRondeIdFromLisible non disponible');
            return null;
        }
    } catch (error) {
        console.error('âŒ [DEBUG] Erreur lors de la rÃ©cupÃ©ration de l\'ID numÃ©rique:', error);
        return null;
    }
}

// ... code avant ...

// Fonction pour valider et terminer la ronde
async function validerEtTerminerRonde() {
    try {
        console.log('ðŸ [TERMINER] DÃ©but de la finalisation de la ronde');
        
        // 1. RÃ©cupÃ©rer l'ID de la ronde
        const rondeIdLisible = localStorage.getItem('rondeActuelleIdLisible') || rondeId;
        const heureFin = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const dateFin = getLocalDateTime();
        
        console.log('ðŸ [TERMINER] DonnÃ©es de finalisation:', {
            rondeId: rondeIdLisible,
            dateFin,
            heureFin
        });
        
        // 2. Mettre Ã  jour le statut de la ronde Ã  "terminee" via IPC
        if (window.electron && window.electron.invoke) {
            console.log('ðŸ”Œ [TERMINER] Appel IPC pour terminer la ronde...');
            console.log('ðŸ”Œ [TERMINER] ParamÃ¨tres envoyÃ©s:', {
                rondeId: rondeIdLisible,
                dateFin,
                heureFin
            });
            
            try {
                const result = await window.electron.invoke('terminer-ronde', {
                    rondeId: rondeIdLisible,
                    dateFin,
                    heureFin
                });
                
                console.log('ðŸ”Œ [TERMINER] RÃ©sultat IPC reÃ§u:', result);
                
                if (result && result.success) {
                    console.log('âœ… [TERMINER] Ronde marquÃ©e comme terminÃ©e dans la base de donnÃ©es');
                } else {
                    console.error('âŒ [TERMINER] Erreur lors de la finalisation:', result?.error);
                    throw new Error(result?.error || 'Erreur lors de la finalisation de la ronde');
                }
            } catch (ipcError) {
                console.error('âŒ [TERMINER] Erreur IPC lors de la finalisation:', ipcError);
                throw new Error(`Erreur IPC: ${ipcError.message}`);
            }
        } else {
            console.warn('âš ï¸ [TERMINER] IPC non disponible, finalisation locale uniquement');
        }
        
        // 3. Exporter les donnÃ©es dans exports_comparaison (si nÃ©cessaire)
        if (window.rondeStore && typeof window.rondeStore.exportForRapport === 'function') {
            const rapportData = window.rondeStore.exportForRapport(rondeIdLisible);
            if (window.electron && window.electron.invoke) {
                try {
                    await window.electron.invoke('save-export-to-database', {
                        ronde_id: rondeIdLisible,
                        nom_fichier: `export_ronde_${rondeIdLisible}_${Date.now()}.json`,
                        contenu_json: JSON.stringify(rapportData),
                        taille_bytes: JSON.stringify(rapportData).length,
                        type_export: 'json'
                    });
                    console.log('âœ… [TERMINER] Export JSON sauvegardÃ©');
                } catch (error) {
                    console.warn('âš ï¸ [TERMINER] Erreur lors de la sauvegarde de l\'export:', error);
                }
            }
        }
        
        // 4. Sauvegarder toutes les mesures de la ronde (si nÃ©cessaire)
        if (typeof sauvegarderToutesMesuresEnFinDeRonde === 'function') {
            try {
                await sauvegarderToutesMesuresEnFinDeRonde();
                console.log('âœ… [TERMINER] Mesures sauvegardÃ©es');
            } catch (error) {
                console.warn('âš ï¸ [TERMINER] Erreur lors de la sauvegarde des mesures:', error);
            }
        }
        
        console.log('ðŸŽ‰ [TERMINER] Ronde finalisÃ©e avec succÃ¨s');
        showStatusMessage('Ronde terminÃ©e avec succÃ¨s !', 'success');
        
        // 5. Rediriger vers la page de rapport
        setTimeout(() => {
            window.location.href = 'rapport_ronde.html';
        }, 2000);
        
    } catch (error) {
        console.error('âŒ [TERMINER] Erreur lors de la finalisation de la ronde:', error);
        showStatusMessage(`Erreur lors de la finalisation: ${error.message}`, 'error');
    }
}
// ... code aprÃ¨s ...

// Fonction pour mettre Ã  jour la barre de progression globale
function updateGlobalProgressBar() {
    try {
        console.log('[PROGRESS BAR] Mise Ã  jour de la barre de progression globale...');
        
        // RÃ©cupÃ©rer les donnÃ©es de vÃ©rification depuis localStorage
        const verifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = verifications[rondeId] || {};
        
        let totalVerifications = 0;
        let completedVerifications = 0;
        let skippedVerifications = 0;
        
        // CORRECTION : Calculer le total des vÃ©rifications depuis le localStorage
        Object.keys(rondeVerifications).forEach(etapeKey => {
            const etapeVerifications = rondeVerifications[etapeKey] || {};
            totalVerifications += Object.keys(etapeVerifications).length;
            
            // Compter les vÃ©rifications complÃ©tÃ©es et sautÃ©es
            Object.values(etapeVerifications).forEach(verifData => {
                if (verifData && verifData.status === 'completed') {
                    completedVerifications++;
                } else if (verifData && (verifData.status === 'skipped' || verifData.status === 'Skip')) {
                    skippedVerifications++;
                }
            });
        });
        
        // Si pas de donnÃ©es dans localStorage, essayer avec etapesData
        if (totalVerifications === 0 && etapesData && etapesData.length > 0) {
            console.log('[PROGRESS BAR] Aucune donnÃ©e dans localStorage, utilisation d\'etapesData...');
            etapesData.forEach(etape => {
                if (window.rondeStore && window.rondeStore.isReady && window.rondeStore.isReady()) {
                    const etapeVerifs = window.rondeStore.getVerifs(etape.numero);
                    if (etapeVerifs) {
                        totalVerifications += Object.keys(etapeVerifs).length;
                    }
                }
            });
        }
        
        // Calculer le pourcentage (complÃ©tÃ©es + sautÃ©es = terminÃ©es)
        const totalDone = completedVerifications + skippedVerifications;
        const percentage = totalVerifications > 0 ? Math.round((totalDone / totalVerifications) * 100) : 0;
        
        // Mettre Ã  jour les Ã©lÃ©ments de la barre de progression
        const progressPercentage = document.getElementById('progressPercentage');
        const progressFill = document.getElementById('progressFill');
        const progressText = document.getElementById('progressText');
        
        if (progressPercentage) {
            progressPercentage.textContent = `${percentage}%`;
        }
        
        if (progressFill) {
            progressFill.style.width = `${percentage}%`;
        }
        
        if (progressText) progressText.textContent = `${totalDone}/${totalVerifications} V.`;
        
        console.log(`[PROGRESS BAR] Progression: ${totalDone}/${totalVerifications} (${percentage}%)`);
        console.log(`[PROGRESS BAR] DÃ©tail: ${completedVerifications} complÃ©tÃ©es + ${skippedVerifications} sautÃ©es = ${totalDone} terminÃ©es`);
        console.log(`[PROGRESS BAR] Debug - rondeVerifications:`, rondeVerifications);
        
        // NOUVEAU : VÃ©rifier si toutes les vÃ©rifications sont terminÃ©es pour afficher le bouton de finalisation
        updateTerminerButton(totalDone, totalVerifications);
        
    } catch (error) {
        console.error('[PROGRESS BAR] Erreur lors de la mise Ã  jour:', error);
    }
}

// NOUVELLE FONCTION : Mettre Ã  jour l'affichage du bouton "Terminer la ronde"
function updateTerminerButton(totalDone, totalVerifications) {
    try {
        const terminerBtn = document.getElementById('terminerRondeBtn');
        const saveBtn = document.getElementById('saveVerificationBtn');
        const nextBtn = document.getElementById('nextVerifBtn');
        
        if (!terminerBtn) {
            console.warn('[TERMINER BTN] Bouton terminerRondeBtn non trouvÃ©');
            return;
        }
        
        // Afficher le bouton "Terminer" si toutes les vÃ©rifications sont terminÃ©es
        if (totalDone > 0 && totalDone >= totalVerifications) {
            console.log('ðŸ [TERMINER BTN] Toutes les vÃ©rifications terminÃ©es, affichage du bouton de finalisation');
            
            // Cacher les boutons normaux
            if (saveBtn) saveBtn.style.display = 'none';
            if (nextBtn) nextBtn.style.display = 'none';
            
            // Afficher le bouton de finalisation
            terminerBtn.style.display = 'inline-block';
            
            // Ajouter une animation d'apparition
            terminerBtn.style.animation = 'fadeInScale 0.5s ease-out';
            
        } else {
            // Cacher le bouton "Terminer" et afficher les boutons normaux
            terminerBtn.style.display = 'none';
            if (saveBtn) saveBtn.style.display = 'inline-block';
            if (nextBtn) nextBtn.style.display = 'inline-block';
        }
        
    } catch (error) {
        console.error('[TERMINER BTN] Erreur lors de la mise Ã  jour du bouton:', error);
    }
}

// NOUVELLE FONCTION : Initialiser les Ã©vÃ©nements du bouton "Terminer la ronde"
function initializeTerminerButton() {
    try {
        const terminerBtn = document.getElementById('terminerRondeBtn');
        
        if (terminerBtn) {
            // Supprimer les Ã©vÃ©nements existants pour Ã©viter les doublons
            terminerBtn.removeEventListener('click', handleTerminerRonde);
            
            // Ajouter le nouvel Ã©vÃ©nement
            terminerBtn.addEventListener('click', handleTerminerRonde);
            
            console.log('âœ… [TERMINER BTN] Ã‰vÃ©nement de clic initialisÃ© pour le bouton de finalisation');
        } else {
            console.warn('[TERMINER BTN] Bouton terminerRondeBtn non trouvÃ© lors de l\'initialisation');
        }
    } catch (error) {
        console.error('[TERMINER BTN] Erreur lors de l\'initialisation du bouton:', error);
    }
}

// NOUVELLE FONCTION : GÃ©rer le clic sur le bouton "Terminer la ronde"
async function handleTerminerRonde() {
    try {
        console.log('ðŸ [TERMINER BTN] Clic sur le bouton de finalisation dÃ©tectÃ©');
        
        // DÃ©sactiver le bouton pour Ã©viter les clics multiples
        const terminerBtn = document.getElementById('terminerRondeBtn');
        if (terminerBtn) {
            terminerBtn.disabled = true;
            terminerBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Finalisation en cours...';
        }
        
        // Appeler la fonction de finalisation
        await validerEtTerminerRonde();
        
    } catch (error) {
        console.error('âŒ [TERMINER BTN] Erreur lors de la finalisation:', error);
        
        // RÃ©activer le bouton en cas d'erreur
        const terminerBtn = document.getElementById('terminerRondeBtn');
        if (terminerBtn) {
            terminerBtn.disabled = false;
            terminerBtn.innerHTML = '<i class="fas fa-flag-checkered"></i> Terminer la ronde';
        }
        
        // Afficher un message d'erreur
        showStatusMessage(`Erreur lors de la finalisation: ${error.message}`, 'error');
    }
}
