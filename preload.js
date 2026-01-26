const { ipcRenderer } = require('electron');

console.log('[PRELOAD] Démarrage du script preload...');

// Exposer les fonctions IPC au processus de rendu
process.once('loaded', () => {
    console.log('[PRELOAD] Process loaded event reçu');
    
    global.electron = {
        invoke: async (channel, ...args) => {
            const validChannels = [
                'login-user',
                'get-users',
                'import-type-de-ronde',
                'update-ronde-type',
                'takePhoto',
                'showAnnexes',
                'checkFileExists',
                'saveVerifications',
                'getRondeData',
                'getVerifications',
                'get-ronde-excel-file',
                'get-ronde-config-file',
                'loadExcelData',
                'getEtapeData',
                'getDataPath',
                'get-ronde-image',
                'get-ronde-type-excel',
                'insert-ronde',
                'get-ronde-types',
                'get-ronde-types-full',
                'get-user-ronde-types',
                'import-ronde-type',
                'delete-ronde-type',
                'get-type-ronde-logo',
                'get-ronde-image',
                'save-ronde-type-logo',
                'save-json-export',
                'save-mesure-to-database',
                'save-export-to-database',
                'get-ronde-id-from-lisible',
                'generate-next-ronde-id',
                'get-last-ronde-id',
                'saveRondeData',
                'get-parsed-ronde-config',
                'get-mesure-config',
                'sauvegarder-ronde-en-cours',
                'get-rondes-historique',
                'get-ronde-pour-reprise',
                'terminer-ronde',
                'delete-ronde-definitivement',
                'save-html2pdf-to-database',
                'get-rapport-pdf',
                'check-pdf-exists',
                'marquer-ronde-validee',
                'get-pending-actions',
                'process-manual-action',
                'delete-pending-action',
                'save-email-config',
                'update-email-config',
                'load-email-config',
                'get-email-config',
                'load-email-configs',
                'delete-email-config',
                'set-active-email-config',
                'test-email',
                'send-rapport-email',
                'open-monitoring',
                'get-monitoring-data'
            ];
            
            console.log(`[PRELOAD] Appel IPC reçu - Canal: ${channel}`, args);
            
            if (validChannels.includes(channel)) {
                try {
                    const result = await ipcRenderer.invoke(channel, ...args);
                    console.log(`[PRELOAD] Résultat IPC - Canal: ${channel}`, result);
                    return result;
                } catch (error) {
                    console.error(`[PRELOAD] Erreur IPC - Canal: ${channel}`, error);
                    throw error;
                }
            }
            throw new Error(`Canal IPC non autorisé: ${channel}`);
        }
    };
    
    // API compatible pour les pages existantes
    global.api = global.electron;
    
    // API moderne pour les nouvelles fonctionnalités
    global.electronAPI = {
        saveJsonExport: async (filename, jsonData) => {
            return await ipcRenderer.invoke('save-json-export', { filename, jsonData });
        },
        saveMesureToDatabase: async (mesureData) => {
            return await ipcRenderer.invoke('save-mesure-to-database', mesureData);
        },
        saveExportToDatabase: async (exportData) => {
            return await ipcRenderer.invoke('save-export-to-database', exportData);
        },
        getRondeIdFromLisible: async (idLisible) => {
            return await ipcRenderer.invoke('get-ronde-id-from-lisible', idLisible);
        },
        generateNextRondeId: async () => {
            return await ipcRenderer.invoke('generate-next-ronde-id');
        },
        getLastRondeId: async () => {
            return await ipcRenderer.invoke('get-last-ronde-id');
        },
        saveRondeData: async (rondeData) => {
            return await ipcRenderer.invoke('saveRondeData', rondeData);
        },
        getParsedRondeConfig: async (typeId) => {
            return await ipcRenderer.invoke('get-parsed-ronde-config', typeId);
        },
        getMesureConfig: async (typeRondeId, etape, questionNumero) => {
            return await ipcRenderer.invoke('get-mesure-config', { typeRondeId, etape, questionNumero });
        }
    };
    
    console.log('[PRELOAD] API Electron exposée avec succès');
}); 