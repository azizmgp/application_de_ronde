/**
 * Script de diagnostic et correction pour le problème des étapes manquantes
 * Utiliser ce script pour identifier la source du problème
 */

class EtapeDebugger {
    constructor() {
        this.logPrefix = '[🔍 ETAPE DEBUG]';
        this.invoke = (ch, ...args) => (window.electron && window.electron.invoke)
            ? window.electron.invoke(ch, ...args)
            : Promise.reject(new Error('API IPC indisponible'));
    }

    /**
     * Diagnostique complet du problème des étapes
     */
    async diagnostiquerProbleme() {
        console.log(`${this.logPrefix} === DÉBUT DU DIAGNOSTIC ===`);
        
        try {
            // 1. Vérifier le localStorage
            this.verifierLocalStorage();
            
            // 2. Vérifier le store centralisé
            await this.verifierStoreCentralise();
            
            // 3. Vérifier les données Excel directement
            await this.verifierDonneesExcel();
            
            // 4. Proposer une solution
            this.proposerSolution();
            
        } catch (error) {
            console.error(`${this.logPrefix} Erreur lors du diagnostic:`, error);
        }
        
        console.log(`${this.logPrefix} === FIN DU DIAGNOSTIC ===`);
    }

    /**
     * Vérifie les données dans localStorage
     */
    verifierLocalStorage() {
        console.log(`${this.logPrefix} Vérification du localStorage...`);
        
        const typeId = localStorage.getItem('rondeActuelleTypeId');
        const rondeId = localStorage.getItem('rondeActuelleId');
        const excelPath = localStorage.getItem('rondeActuelleExcelPath');
        const fromDB = localStorage.getItem('rondeActuelleExcelFromDB');
        const excelBuffer = localStorage.getItem('rondeActuelleExcelBuffer');
        
        console.log(`${this.logPrefix} typeId:`, typeId);
        console.log(`${this.logPrefix} rondeId:`, rondeId);
        console.log(`${this.logPrefix} excelPath:`, excelPath);
        console.log(`${this.logPrefix} fromDB:`, fromDB);
        console.log(`${this.logPrefix} excelBuffer disponible:`, !!excelBuffer);
        
        if (!typeId) {
            console.error(`${this.logPrefix} ❌ PROBLÈME: typeId manquant dans localStorage`);
            return false;
        }
        
        console.log(`${this.logPrefix} ✅ localStorage semble correct`);
        return true;
    }

    /**
     * Vérifie le store centralisé
     */
    async verifierStoreCentralise() {
        console.log(`${this.logPrefix} Vérification du store centralisé...`);
        
        const rondeStore = window.rondeStore;
        
        if (!rondeStore) {
            console.error(`${this.logPrefix} ❌ PROBLÈME: Store centralisé non disponible`);
            return false;
        }
        
        console.log(`${this.logPrefix} Store présent:`, !!rondeStore);
        console.log(`${this.logPrefix} Store prêt:`, rondeStore.isReady ? rondeStore.isReady() : 'méthode isReady manquante');
        
        if (rondeStore.isReady && rondeStore.isReady()) {
            const etapes = rondeStore.getEtapes();
            const verifications = rondeStore.data?.excelData?.verifications || {};
            
            console.log(`${this.logPrefix} Étapes dans le store:`, etapes);
            console.log(`${this.logPrefix} Nombre d'étapes:`, etapes?.length || 0);
            // Log de debug supprimé
            
            // Détailler chaque étape
            if (etapes && etapes.length > 0) {
                etapes.forEach(etape => {
                    const etapeVerifs = verifications[etape.numero] || {};
                    // Log de debug supprimé
                });
            } else {
                console.error(`${this.logPrefix} ❌ PROBLÈME: Aucune étape dans le store`);
                return false;
            }
        } else {
            console.error(`${this.logPrefix} ❌ PROBLÈME: Store non initialisé`);
            return false;
        }
        
        console.log(`${this.logPrefix} ✅ Store centralisé semble correct`);
        return true;
    }

    /**
     * Vérifie les données Excel directement
     */
    async verifierDonneesExcel() {
        console.log(`${this.logPrefix} Vérification des données Excel...`);
        
        try {
            const typeId = localStorage.getItem('rondeActuelleTypeId');
            if (!typeId) {
                console.error(`${this.logPrefix} ❌ Impossible de vérifier Excel: typeId manquant`);
                return false;
            }
            
            // Demander les données Excel au processus principal
            const result = await this.invoke('get-parsed-ronde-config', typeId);
            
            if (!result.success) {
                console.error(`${this.logPrefix} ❌ PROBLÈME: Échec récupération Excel:`, result.error);
                return false;
            }
            
            const excelData = result.excelData;
            console.log(`${this.logPrefix} Données Excel récupérées:`, excelData);
            console.log(`${this.logPrefix} Étapes Excel:`, excelData.etapes);
            // Log de debug supprimé
            
            // Analyser la structure
            if (excelData.etapes && excelData.etapes.length > 0) {
                console.log(`${this.logPrefix} ✅ ${excelData.etapes.length} étapes trouvées dans Excel`);
                excelData.etapes.forEach((etape, index) => {
                    console.log(`${this.logPrefix} Étape ${index}: numéro=${etape.numero}, titre="${etape.titre}"`);
                });
            } else {
                console.error(`${this.logPrefix} ❌ PROBLÈME: Aucune étape dans les données Excel`);
                return false;
            }
            
            return true;
            
        } catch (error) {
            console.error(`${this.logPrefix} ❌ Erreur vérification Excel:`, error);
            return false;
        }
    }

    /**
     * Propose une solution basée sur le diagnostic
     */
    proposerSolution() {
        console.log(`${this.logPrefix} === SOLUTIONS PROPOSÉES ===`);
        
        console.log(`${this.logPrefix} 1. Forcer la réinitialisation du store:`);
        console.log(`${this.logPrefix}    await etapeDebugger.forcerReinitialisation()`);
        
        console.log(`${this.logPrefix} 2. Vérifier la cohérence des numéros d'étapes:`);
        console.log(`${this.logPrefix}    etapeDebugger.verifierCoherenceEtapes()`);
        
        console.log(`${this.logPrefix} 3. Corriger le mapping des étapes:`);
        console.log(`${this.logPrefix}    await etapeDebugger.corrigerMappingEtapes()`);
    }

    /**
     * Force la réinitialisation du store
     */
    async forcerReinitialisation() {
        console.log(`${this.logPrefix} Forçage de la réinitialisation du store...`);
        
        try {
            const rondeStore = window.rondeStore;
            if (!rondeStore) {
                throw new Error('Store non disponible');
            }
            
            // Récupérer les paramètres de la ronde actuelle
            const typeId = localStorage.getItem('rondeActuelleTypeId');
            const rondeId = localStorage.getItem('rondeActuelleId');
            const typeRonde = localStorage.getItem('rondeActuelleType');
            const site = localStorage.getItem('rondeActuelleSite');
            
            console.log(`${this.logPrefix} Réinitialisation avec:`, { typeId, rondeId, site });
            
            // Récupérer les données Excel fraîches
            const result = await this.invoke('get-parsed-ronde-config', typeId);
            
            if (!result.success) {
                throw new Error(`Échec récupération données: ${result.error}`);
            }
            
            // Réinitialiser le store
            rondeStore.reset();
            const success = await rondeStore.initialize({
                typeRondeId: typeId,
                rondeId: rondeId,
                typeRonde: typeRonde ? JSON.parse(typeRonde) : null,
                site: site,
                excelData: result.excelData
            });
            
            if (success) {
                console.log(`${this.logPrefix} ✅ Store réinitialisé avec succès`);
                console.log(`${this.logPrefix} Nouvelles données:`, {
                    etapes: rondeStore.getEtapes(),
                    verifications: Object.keys(rondeStore.data.excelData.verifications)
                });
                return true;
            } else {
                throw new Error('Échec de la réinitialisation');
            }
            
        } catch (error) {
            console.error(`${this.logPrefix} ❌ Erreur lors de la réinitialisation:`, error);
            return false;
        }
    }

    /**
     * Vérifie la cohérence des numéros d'étapes
     */
    verifierCoherenceEtapes() {
        console.log(`${this.logPrefix} Vérification de la cohérence des numéros d'étapes...`);
        
        const rondeStore = window.rondeStore;
        if (!rondeStore || !rondeStore.isReady()) {
            console.error(`${this.logPrefix} ❌ Store non disponible pour la vérification`);
            return false;
        }
        
        const etapes = rondeStore.getEtapes();
        const verifications = rondeStore.data.excelData.verifications;
        
        console.log(`${this.logPrefix} Étapes disponibles:`, etapes.map(e => e.numero));
        // Log de debug supprimé
        
        // Vérifier que chaque étape a des vérifications
        let problemes = [];
        etapes.forEach(etape => {
            const etapeVerifs = verifications[etape.numero];
            if (!etapeVerifs || Object.keys(etapeVerifs).length === 0) {
                problemes.push(`Étape ${etape.numero} "${etape.titre}": aucune vérification`);
            } else {
                // Log de debug supprimé
            }
        });
        
        if (problemes.length > 0) {
            console.error(`${this.logPrefix} ❌ Problèmes détectés:`, problemes);
            return false;
        }
        
        console.log(`${this.logPrefix} ✅ Cohérence des étapes validée`);
        return true;
    }

    /**
     * Teste la navigation vers une étape spécifique
     */
    async testerNavigationEtape(etapeNumero) {
        console.log(`${this.logPrefix} Test de navigation vers l'étape ${etapeNumero}...`);
        
        const rondeStore = window.rondeStore;
        if (!rondeStore || !rondeStore.isReady()) {
            console.error(`${this.logPrefix} ❌ Store non disponible`);
            return false;
        }
        
        const etapes = rondeStore.getEtapes();
        const etapeExiste = etapes.some(e => e.numero === etapeNumero);
        
        console.log(`${this.logPrefix} Étape ${etapeNumero} existe:`, etapeExiste);
        
        if (etapeExiste) {
            const etape = rondeStore.getEtape(etapeNumero);
            const verifications = rondeStore.getVerifs(etapeNumero);
            
            console.log(`${this.logPrefix} Détails étape ${etapeNumero}:`, etape);
            console.log(`${this.logPrefix} Vérifications étape ${etapeNumero}:`, verifications);
            
            return true;
        } else {
            console.error(`${this.logPrefix} ❌ Étape ${etapeNumero} n'existe pas`);
            console.log(`${this.logPrefix} Étapes disponibles:`, etapes.map(e => `${e.numero}: ${e.titre}`));
            return false;
        }
    }
}

// Instance globale pour utilisation dans la console
window.etapeDebugger = new EtapeDebugger();

console.log('🔍 Debugger d\'étapes chargé. Utilisation:');
console.log('- await etapeDebugger.diagnostiquerProbleme()');
console.log('- await etapeDebugger.forcerReinitialisation()');
console.log('- etapeDebugger.verifierCoherenceEtapes()');
console.log('- await etapeDebugger.testerNavigationEtape(2)'); 