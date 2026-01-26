const { contextBridge, ipcRenderer } = require('electron');
console.log('[PRELOAD] Démarrage du script preload minimal...');

// Liste blanche des canaux IPC autorisés
const VALID_CHANNELS = [
    // Navigation & base
    'navigate', 'login-user', 'login-offline', 'init-offline-mode', 'get-offline-status', 'get-sync-history', 'get-last-successful-sync', 'clear-sync-history', 'set-app-mode',
    'preload-ronde-types', 'check-preloaded-types', 'sync-offline-data',
    // Ronde types & config
    'import-type-de-ronde', 'import-ronde-type', 'update-ronde-type', 'delete-ronde-type', 'validate-excel-file',
    'get-ronde-types', 'get-ronde-types-full', 'get-user-ronde-types',
    'get-ronde-excel-file', 'get-ronde-type-excel', 'get-ronde-config-file', 'get-parsed-ronde-config',
    // Users
    'get-users', 'add-user', 'update-user', 'delete-user',
    // Ronde workflow
    'insert-ronde', 'generate-next-ronde-id', 'get-ronde-id-from-lisible', 'get-last-ronde-id',
    'saveRondeData', 'sauvegarder-ronde-en-cours', 'getRondeData', 'getVerifications', 'saveVerifications',
    'get-ronde-pour-reprise', 'get-ronde-heure-fin', 'terminer-ronde', 'delete-ronde-definitivement', 'marquer-ronde-validee',
    'get-active-ronde', 'mark-ronde-abandoned',
    // Images & fichiers
    'get-ronde-image', 'get-plan-general-image', 'get-type-ronde-logo', 'save-ronde-type-logo', 'get-etape-image', 'get-image-secure',
    'get-local-image', 'upload-image-minio', 'get-etape-vue3d-carousel', 'get-etape-vue3d-carousel-proxy',
    'get-minio-image-proxy', 'test-minio-direct', 'readJsonConfig', 'save-image-file', 'save-photo-to-ronde', 'get-photo-data-url',
    'get-maquette-image',
    // Excel & fichiers
    'open-excel-by-id', 'open-pdf-file',
    // Mesures / exports
    'save-json-export', 'save-mesure-to-database', 'save-export-to-database', 'get-mesure-config', 'save-mesures-export-json',
    // Historique & rapports
    'get-rondes-historique', 'get-rondes-pour-historique', 'get-rondes-valides-rapports', 'get-rapports-status',
    'supprimer-rapport-logique', 'supprimer-rapport-definitivement', 'get-rapport-pdf', 'check-pdf-exists', 'generate-pdf-from-rapport', 'save-html2pdf-to-database',
    'generate-pdf-from-rapport', 'save-pdf-ronde', 'save-mesures-export-json',
    // Rapports JSON fichiers
    'list-rapports-json', 'read-rapport-json', 'get-rapports-from-db', 'get-ronde-types-map', 'get-mesures-json',
    // Email configs
    'save-email-config', 'update-email-config', 'load-email-config', 'load-email-configs', 'delete-email-config',
    'set-active-email-config', 'reactivate-email-config', 'load-all-email-configs', 'get-email-config', 'test-email', 'send-rapport-email',
    'enqueue-email-action', 'get-pending-actions', 'process-manual-action', 'delete-pending-action',
    // Maintenance / utilitaires
    'cleanup-ronde-ids', 'valider-ronde-manuellement',
    // Monitoring
    'open-monitoring', 'get-monitoring-data',
    // Synchronisation automatique
    'start-auto-sync', 'get-sync-status', 'pause-sync', 'resume-sync', 'get-sync-queue', 'subscribe-sync-events', 'sync-single-ronde', 'retry-sync-rondes'
];

// Wrapper générique qui supporte plusieurs arguments (ex: login-user email, password)
contextBridge.exposeInMainWorld('electron', {
    invoke: async (channel, ...args) => {
        // Logs de debug supprimés pour éviter les re-renders
        if (typeof channel !== 'string') {
            throw new Error('Canal IPC invalide (doit être une chaîne)');
        }
        if (!VALID_CHANNELS.includes(channel)) {
            throw new Error(`Canal IPC non autorisé: ${channel}`);
        }
        try {
            return await ipcRenderer.invoke(channel, ...args);
        } catch (err) {
            console.error('[PRELOAD] Erreur IPC', channel, err);
            throw err;
        }
    },
    receive: (channel, func) => {
        const validReceiveChannels = ['sync-event'];
        if (validReceiveChannels.includes(channel)) {
            // Strip event as it includes sender
            ipcRenderer.on(channel, (event, ...args) => func(...args));
        } else {
            throw new Error(`Canal receive non autorisé: ${channel}`);
        }
    }
});

contextBridge.exposeInMainWorld('api', {
    readJsonConfig: (jsonPath) => ipcRenderer.invoke('readJsonConfig', jsonPath)
});

window.addEventListener('DOMContentLoaded', () => {
    console.log('[PRELOAD] Préload minimal chargé. Canaux autorisés:', VALID_CHANNELS.length);
});