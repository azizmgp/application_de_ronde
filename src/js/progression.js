/**
 * FICHIER CENTRALISÉ POUR LE CALCUL DE PROGRESSION
 * 
 * Ce fichier contient la logique unique de calcul de progression
 * utilisée par TOUTES les pages (etape.js, verification.js, rapport_ronde.js, etc.)
 * pour garantir la cohérence entre les différentes interfaces.
 */

/**
 * Calcule la progression globale de la ronde (en %)
 * Prend en compte toutes les vérifications de toutes les étapes
 * completed ou skipped = fait
 * 
 * FONCTION CENTRALISÉE - NE PAS DUPLIQUER CETTE LOGIQUE
 * 
 * @param {Array} etapesData - Tableau des étapes
 * @param {Object} verificationsParEtape - Objet des vérifications par étape (fallback)
 * @param {string} contexteName - Nom du contexte pour les logs (ex: 'ETAPE', 'VERIF', 'RAPPORT')
 * @returns {number} Pourcentage de progression (0-100)
 */
function calculateProgressionCentralisee(etapesData, verificationsParEtape, contexteName = 'GLOBAL') {
    let totalVerifs = 0;
    let completedVerifs = 0;
    
    console.log(`[PROGRESSION ${contexteName}] === CALCUL CENTRALISÉ ===`);
    console.log(`[PROGRESSION ${contexteName}] etapesData:`, etapesData);
    console.log(`[PROGRESSION ${contexteName}] verificationsParEtape:`, verificationsParEtape);
    
    // Debug des sources de rondeId
    const rondeId1 = window.rondeId;
    const rondeId2 = localStorage.getItem('rondeActuelleId');
    const rondeId3 = localStorage.getItem('rondeId');
    const rondeId4 = localStorage.getItem('rondeActuelleIdLisible');
    
    console.log(`[PROGRESSION ${contexteName}] Sources rondeId:`, {
        'window.rondeId': rondeId1,
        'localStorage.rondeActuelleId': rondeId2,
        'localStorage.rondeId': rondeId3,
        'localStorage.rondeActuelleIdLisible': rondeId4
    });
    
    // Récupérer les vraies données depuis localStorage pour les vérifications complétées
    try {
        const rondeId = rondeId1 || rondeId2 || rondeId3 || rondeId4;
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        
        console.log(`[PROGRESSION ${contexteName}] rondeId utilisé:`, rondeId);
        // Log de debug supprimé
        console.log(`[PROGRESSION ${contexteName}] rondeVerifications:`, rondeVerifications);
        
        etapesData.forEach(etape => {
            // CALCUL DU TOTAL : Utiliser la structure de l'étape (toutes les vérifications possibles)
            let etapeTotal = 0;
            
            // Méthode 1: Si l'étape a une propriété verifications (liste des vérifications possibles)
            if (etape.verifications && Array.isArray(etape.verifications)) {
                etapeTotal = etape.verifications.length;
                console.log(`[PROGRESSION ${contexteName}] Étape ${etape.numero}: Total depuis etape.verifications = ${etapeTotal}`);
            }
            // Méthode 2: Si elle a une propriété questionsCount
            else if (etape.questionsCount && typeof etape.questionsCount === 'number') {
                etapeTotal = etape.questionsCount;
                console.log(`[PROGRESSION ${contexteName}] Étape ${etape.numero}: Total depuis etape.questionsCount = ${etapeTotal}`);
            }
            // Méthode 3: Fallback sur rondeStore si disponible
            else if (window.rondeStore && window.rondeStore.isReady && window.rondeStore.isReady()) {
                const storeVerifs = window.rondeStore.getAllVerifsForEtape ? window.rondeStore.getAllVerifsForEtape(etape.numero) : {};
                etapeTotal = Object.keys(storeVerifs).length;
                console.log(`[PROGRESSION ${contexteName}] Étape ${etape.numero}: Total depuis rondeStore = ${etapeTotal}`);
            }
            // Méthode 4: Fallback sur verificationsParEtape (peut être incomplet)
            else {
                const etapeVerifs = verificationsParEtape[etape.numero] || {};
                etapeTotal = Object.keys(etapeVerifs).length;
                console.log(`[PROGRESSION ${contexteName}] Étape ${etape.numero}: Total depuis verificationsParEtape (fallback) = ${etapeTotal}`);
            }
            
            // CALCUL DES COMPLÉTÉES : Utiliser localStorage (vérifications réellement sauvegardées)
            const etapeVerifsCompletees = rondeVerifications[etape.numero] || {};
            const etapeCompleted = Object.values(etapeVerifsCompletees).filter(v => 
                v.status === 'completed' || v.status === 'skipped' || v.status === 'Skip'
            ).length;
            
            totalVerifs += etapeTotal;
            completedVerifs += etapeCompleted;
            
            // Log de debug supprimé
            console.log(`[PROGRESSION ${contexteName}] Étape ${etape.numero} vérifications complétées:`, Object.values(etapeVerifsCompletees).map(v => ({status: v.status, id: v.id})));
        });
        
        const percentage = totalVerifs > 0 ? Math.round((completedVerifs / totalVerifs) * 100) : 0;
        console.log(`[PROGRESSION ${contexteName}] RÉSULTAT FINAL: ${completedVerifs}/${totalVerifs} = ${percentage}%`);
        
        // Debug supplémentaire si le résultat est 0%
        if (percentage === 0 && Object.keys(rondeVerifications).length > 0) {
            console.warn(`[PROGRESSION ${contexteName}] ⚠️ ATTENTION: 0% calculé mais des vérifications existent dans localStorage!`);
            console.log(`[PROGRESSION ${contexteName}] Structure rondeVerifications:`, rondeVerifications);
        }
        
        return percentage;
        
    } catch (error) {
        console.error(`[PROGRESSION ${contexteName}] Erreur dans le calcul centralisé:`, error);
        
        // Fallback complet sur l'ancienne méthode
        totalVerifs = 0;
        completedVerifs = 0;
        
        etapesData.forEach(etape => {
            const etapeVerifs = verificationsParEtape[etape.numero] || {};
            const etapeTotal = Object.keys(etapeVerifs).length;
            const etapeCompleted = Object.values(etapeVerifs).filter(v => 
                v.status === 'completed' || v.status === 'skipped' || v.status === 'Skip'
            ).length;
            
            totalVerifs += etapeTotal;
            completedVerifs += etapeCompleted;
            
            console.log(`[PROGRESSION ${contexteName}] FALLBACK Étape ${etape.numero}: ${etapeCompleted}/${etapeTotal} vérifications`);
        });
        
        const percentage = totalVerifs > 0 ? Math.round((completedVerifs / totalVerifs) * 100) : 0;
        console.log(`[PROGRESSION ${contexteName}] FALLBACK RÉSULTAT: ${completedVerifs}/${totalVerifs} = ${percentage}%`);
        return percentage;
    }
}

/**
 * Vérifie si TOUTES les vérifications sont réellement complétées
 * Utilisé pour déterminer si le bouton "Terminer la ronde" doit être affiché
 * 
 * @param {Array} etapesData - Tableau des étapes
 * @param {Object} verificationsParEtape - Objet des vérifications par étape (fallback)
 * @param {string} contexteName - Nom du contexte pour les logs
 * @returns {boolean} true si toutes les vérifications sont complétées
 */
function areAllVerificationsCompletedCentralisee(etapesData, verificationsParEtape, contexteName = 'GLOBAL') {
    try {
        const rondeId = window.rondeId || localStorage.getItem('rondeActuelleId') || localStorage.getItem('rondeId');
        const allVerifications = JSON.parse(localStorage.getItem('verifications') || '{}');
        const rondeVerifications = allVerifications[rondeId] || {};
        
        let totalVerifs = 0;
        let completedVerifs = 0;
        
        etapesData.forEach(etape => {
            const etapeVerifsLocalStorage = rondeVerifications[etape.numero] || {};
            const etapeVerifs = Object.keys(etapeVerifsLocalStorage).length > 0 
                ? etapeVerifsLocalStorage 
                : (verificationsParEtape[etape.numero] || {});
            
            Object.values(etapeVerifs).forEach(verif => {
                totalVerifs++;
                if (verif.status === 'completed' || verif.status === 'skipped' || verif.status === 'Skip') {
                    completedVerifs++;
                }
            });
        });
        
        const allCompleted = totalVerifs > 0 && completedVerifs === totalVerifs;
        console.log(`[COMPLETION ${contexteName}] Total: ${totalVerifs}, Complétées: ${completedVerifs}, Toutes complétées: ${allCompleted}`);
        
        return allCompleted;
    } catch (error) {
        console.error(`[COMPLETION ${contexteName}] Erreur:`, error);
        return false;
    }
}

/**
 * Initialise les fonctions de progression globales
 * À appeler dans chaque fichier qui utilise les calculs de progression
 */
function initProgressionGlobale() {
    // Exposer les fonctions au niveau global pour compatibilité
    window.calculateProgressionCentralisee = calculateProgressionCentralisee;
    window.areAllVerificationsCompletedCentralisee = areAllVerificationsCompletedCentralisee;
    
    console.log('✅ Fonctions de progression centralisées initialisées');
}

// Auto-initialisation si le fichier est chargé
if (typeof window !== 'undefined') {
    initProgressionGlobale();
}

// Exposer pour les modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        calculateProgressionCentralisee,
        areAllVerificationsCompletedCentralisee,
        initProgressionGlobale
    };
}
