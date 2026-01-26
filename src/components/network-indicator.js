/**
 * Indicateur de connexion réseau global
 * Composant léger et réutilisable pour toutes les pages
 * 
 * Usage:
 *   <script src="../components/network-indicator.js"></script>
 *   <script>initNetworkIndicator();</script>
 */

function initNetworkIndicator() {
    // Créer l'indicateur s'il n'existe pas déjà
    if (document.getElementById('global-network-indicator')) {
        return; // Déjà initialisé
    }

    // Créer le conteneur de l'indicateur
    const indicator = document.createElement('div');
    indicator.id = 'global-network-indicator';
    indicator.style.cssText = `
        position: fixed;
        top: 62px;
        right: 15px;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 10px;
        border-radius: 12px;
        font-size: 0.75rem;
        font-family: 'Segoe UI', sans-serif;
        font-weight: 500;
        box-shadow: 0 1px 4px rgba(0,0,0,0.1);
        z-index: 9998;
        transition: all 0.3s ease;
        cursor: pointer;
        opacity: 0.85;
    `;

    // Ajouter au body
    document.body.appendChild(indicator);

    // Effet hover
    indicator.addEventListener('mouseenter', function() {
        indicator.style.opacity = '1';
        indicator.style.transform = 'scale(1.05)';
    });
    
    indicator.addEventListener('mouseleave', function() {
        indicator.style.opacity = '0.85';
        indicator.style.transform = 'scale(1)';
    });

    // État de connexion réel
    let isReallyOnline = navigator.onLine;
    let checkInProgress = false;

    // Fonction pour vérifier la vraie connexion internet (ping réel)
    async function checkRealConnection() {
        if (checkInProgress) return isReallyOnline;
        
        checkInProgress = true;
        
        try {
            // Essayer de charger un petit fichier depuis le serveur
            const serverIP = localStorage.getItem('server_ip') || '';
            const urls = [];
            
            // Ajouter l'URL du serveur si disponible
            if (serverIP) {
                urls.push(`https://${serverIP}:3000/health`);
                urls.push(`https://${serverIP}:3000/favicon.ico`);
            }
            
            // Ajouter des URLs de secours pour vérifier la vraie connexion internet
            urls.push('https://www.google.com/favicon.ico');
            urls.push('https://www.cloudflare.com/favicon.ico');
            
            // Tester avec timeout court
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 3000);
            
            for (const url of urls) {
                try {
                    const response = await fetch(url, {
                        method: 'HEAD',
                        mode: 'no-cors',
                        cache: 'no-cache',
                        signal: controller.signal
                    });
                    clearTimeout(timeoutId);
                    checkInProgress = false;
                    isReallyOnline = true;
                    return true;
                } catch (e) {
                    // Continue vers l'URL suivante
                    continue;
                }
            }
            
            clearTimeout(timeoutId);
            checkInProgress = false;
            isReallyOnline = false;
            return false;
        } catch (error) {
            checkInProgress = false;
            isReallyOnline = false;
            return false;
        }
    }

    // Fonction pour mettre à jour l'apparence
    function updateIndicator() {
        if (isReallyOnline) {
            indicator.innerHTML = '<i class="fas fa-wifi" style="font-size:0.7rem;"></i> En ligne';
            indicator.style.background = '#4caf50';
            indicator.style.color = 'white';
            indicator.title = 'Connexion internet active';
        } else {
            indicator.innerHTML = '<i class="fas fa-wifi-slash" style="font-size:0.7rem;"></i> Hors ligne';
            indicator.style.background = '#ff9800';
            indicator.style.color = 'white';
            indicator.title = 'Aucune connexion internet';
        }
    }

    // Fonction pour afficher une notification temporaire
    function showNotification(message, type = 'success') {
        const notification = document.createElement('div');
        notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 15px 20px;
            border-radius: 8px;
            font-family: 'Segoe UI', sans-serif;
            font-size: 0.95rem;
            box-shadow: 0 4px 12px rgba(0,0,0,0.2);
            z-index: 9999;
            animation: slideInRight 0.3s ease-out;
            max-width: 300px;
            background: ${type === 'success' ? '#4caf50' : '#ff9800'};
            color: white;
        `;
        notification.innerHTML = message;
        document.body.appendChild(notification);

        // Animation CSS si elle n'existe pas
        if (!document.getElementById('network-indicator-styles')) {
            const style = document.createElement('style');
            style.id = 'network-indicator-styles';
            style.textContent = `
                @keyframes slideInRight {
                    from {
                        transform: translateX(400px);
                        opacity: 0;
                    }
                    to {
                        transform: translateX(0);
                        opacity: 1;
                    }
                }
                @keyframes slideOutRight {
                    from {
                        transform: translateX(0);
                        opacity: 1;
                    }
                    to {
                        transform: translateX(400px);
                        opacity: 0;
                    }
                }
            `;
            document.head.appendChild(style);
        }

        // Auto-suppression
        setTimeout(() => {
            notification.style.animation = 'slideOutRight 0.3s ease-out';
            setTimeout(() => notification.remove(), 300);
        }, 4000);
    }

    // Écouter les événements de connexion (avec vérification réelle)
    window.addEventListener('online', async function() {
        console.log('🌐 [RÉSEAU] Événement online détecté, vérification...');
        
        // Vérifier la vraie connexion
        const reallyOnline = await checkRealConnection();
        
        if (reallyOnline) {
            console.log('✅ [RÉSEAU] Connexion confirmée');
            updateIndicator();
            
            // TOUJOURS mettre à jour le localStorage à 'online' quand connecté
            localStorage.setItem('app_mode', 'online');
            // Mettre à jour aussi le store du main process
            if (window.electron && window.electron.invoke) {
                window.electron.invoke('set-app-mode', 'online').catch(e => console.warn('[RÉSEAU] Erreur set-app-mode:', e));
            }
            console.log('📱 [RÉSEAU] Mode app mis à jour: ONLINE');
            
            // Déclencher un événement personnalisé pour notifier toutes les pages
            window.dispatchEvent(new CustomEvent('app-mode-changed', { 
                detail: { mode: 'online', isOnline: true } 
            }));
            console.log('🔔 [EVENT] Événement app-mode-changed déclenché: ONLINE');
            
            // Notification
            showNotification(
                '<i class="fas fa-wifi"></i> <strong>Connexion rétablie</strong><br><small>Vous êtes de nouveau en ligne</small>',
                'success'
            );
        } else {
            console.log('⚠️ [RÉSEAU] Pas de connexion internet réelle');
            isReallyOnline = false;
            updateIndicator();
        }
    });

    window.addEventListener('offline', function() {
        console.log('📵 [RÉSEAU] Connexion perdue');
        isReallyOnline = false;
        updateIndicator();
        
        // Mettre à jour le localStorage
        localStorage.setItem('app_mode', 'offline');
        // Mettre à jour aussi le store du main process
        if (window.electron && window.electron.invoke) {
            window.electron.invoke('set-app-mode', 'offline').catch(e => console.warn('[RÉSEAU] Erreur set-app-mode:', e));
        }
        
        // Déclencher un événement personnalisé pour notifier toutes les pages
        window.dispatchEvent(new CustomEvent('app-mode-changed', { 
            detail: { mode: 'offline', isOnline: false } 
        }));
        console.log('🔔 [EVENT] Événement app-mode-changed déclenché: OFFLINE');
        
        // Notification
        showNotification(
            '<i class="fas fa-wifi-slash"></i> <strong>Connexion perdue</strong><br><small>Certaines fonctionnalités sont désactivées</small>',
            'warning'
        );
    });

    // Clic sur l'indicateur pour afficher des infos et forcer une vérification
    indicator.addEventListener('click', async function() {
        indicator.style.opacity = '0.5';
        indicator.innerHTML = '<i class="fas fa-spinner fa-spin" style="font-size:0.7rem;"></i> Vérification...';
        
        // Forcer une nouvelle vérification
        const wasOnline = isReallyOnline;
        checkInProgress = false; // Reset le flag pour forcer une nouvelle vérification
        const reallyOnline = await checkRealConnection();
        
        // Mettre à jour le localStorage selon le résultat
        if (reallyOnline) {
            localStorage.setItem('app_mode', 'online');
            if (window.electron && window.electron.invoke) {
                window.electron.invoke('set-app-mode', 'online').catch(e => console.warn('[RÉSEAU] Erreur set-app-mode:', e));
            }
            console.log('📱 [CLIC] Mode app mis à jour: ONLINE');
        } else {
            localStorage.setItem('app_mode', 'offline');
            if (window.electron && window.electron.invoke) {
                window.electron.invoke('set-app-mode', 'offline').catch(e => console.warn('[RÉSEAU] Erreur set-app-mode:', e));
            }
            console.log('📱 [CLIC] Mode app mis à jour: OFFLINE');
        }
        
        // Si l'état a changé, déclencher l'événement
        if (wasOnline !== reallyOnline) {
            window.dispatchEvent(new CustomEvent('app-mode-changed', { 
                detail: { mode: reallyOnline ? 'online' : 'offline', isOnline: reallyOnline } 
            }));
            console.log(`🔔 [EVENT] Événement app-mode-changed déclenché: ${reallyOnline ? 'ONLINE' : 'OFFLINE'}`);
        }
        
        const appMode = localStorage.getItem('app_mode') || 'online';
        
        updateIndicator();
        indicator.style.opacity = '0.85';
        
        alert(
            `État de la connexion:\n\n` +
            `• Connexion internet: ${reallyOnline ? 'Active ✅' : 'Inactive ❌'}\n` +
            `• Mode application: ${appMode.toUpperCase()}\n` +
            `• Envoi d'emails: ${reallyOnline && appMode === 'online' ? 'Disponible ✅' : 'Désactivé ❌'}`
        );
    });

    // Vérification périodique (toutes les 30 secondes)
    setInterval(async function() {
        const wasOnline = isReallyOnline;
        await checkRealConnection();
        
        // Si l'état a changé, mettre à jour l'UI
        if (wasOnline !== isReallyOnline) {
            console.log(`🔄 [RÉSEAU] État changé: ${isReallyOnline ? 'EN LIGNE' : 'HORS LIGNE'}`);
            updateIndicator();
            
            if (isReallyOnline) {
                localStorage.setItem('app_mode', 'online');
                if (window.electron && window.electron.invoke) {
                    window.electron.invoke('set-app-mode', 'online').catch(e => console.warn('[RÉSEAU] Erreur set-app-mode:', e));
                }
                
                // Déclencher l'événement de changement
                window.dispatchEvent(new CustomEvent('app-mode-changed', { 
                    detail: { mode: 'online', isOnline: true } 
                }));
                console.log('🔔 [EVENT] Événement app-mode-changed déclenché: ONLINE');
                
                showNotification(
                    '<i class="fas fa-wifi"></i> <strong>Connexion rétablie</strong><br><small>Vous êtes de nouveau en ligne</small>',
                    'success'
                );
                
                // Déclencher la synchronisation automatique après un délai de stabilisation
                setTimeout(async () => {
                    try {
                        console.log('🔄 [AUTO-SYNC] Déclenchement suite à reconnexion...');
                        
                        if (window.electron && window.electron.invoke) {
                            const result = await window.electron.invoke('start-auto-sync', { source: 'reconnexion' });
                            
                            if (result.success && result.rondesCount > 0) {
                                showNotification(
                                    `<i class="fas fa-sync-alt"></i> <strong>Synchronisation démarrée</strong><br><small>${result.rondesCount} ronde(s) en cours de synchronisation...</small>`,
                                    'info'
                                );
                            } else if (result.success && result.rondesCount === 0) {
                                console.log('✅ [AUTO-SYNC] Aucune ronde à synchroniser');
                            }
                        }
                    } catch (error) {
                        console.error('❌ [AUTO-SYNC] Erreur déclenchement:', error);
                    }
                }, 2000); // Délai de 2 secondes pour stabilisation de la connexion
            } else {
                localStorage.setItem('app_mode', 'offline');
                if (window.electron && window.electron.invoke) {
                    window.electron.invoke('set-app-mode', 'offline').catch(e => console.warn('[RÉSEAU] Erreur set-app-mode:', e));
                }
                
                // Déclencher l'événement de changement
                window.dispatchEvent(new CustomEvent('app-mode-changed', { 
                    detail: { mode: 'offline', isOnline: false } 
                }));
                console.log('🔔 [EVENT] Événement app-mode-changed déclenché: OFFLINE');
                
                showNotification(
                    '<i class="fas fa-wifi-slash"></i> <strong>Connexion perdue</strong><br><small>Certaines fonctionnalités sont désactivées</small>',
                    'warning'
                );
            }
        }
    }, 30000); // 30 secondes

    // Initialisation avec vérification réelle
    (async function() {
        await checkRealConnection();
        updateIndicator();
        
        // Mettre à jour le localStorage dès l'initialisation
        if (isReallyOnline) {
            localStorage.setItem('app_mode', 'online');
            if (window.electron && window.electron.invoke) {
                window.electron.invoke('set-app-mode', 'online').catch(e => console.warn('[RÉSEAU] Erreur set-app-mode:', e));
            }
            console.log(`✅ [NETWORK INDICATOR] Indicateur initialisé - État: EN LIGNE`);
            console.log(`📱 [INIT] Mode app: ONLINE`);
        } else {
            localStorage.setItem('app_mode', 'offline');
            if (window.electron && window.electron.invoke) {
                window.electron.invoke('set-app-mode', 'offline').catch(e => console.warn('[RÉSEAU] Erreur set-app-mode:', e));
            }
            console.log(`✅ [NETWORK INDICATOR] Indicateur initialisé - État: HORS LIGNE`);
            console.log(`📱 [INIT] Mode app: OFFLINE`);
        }
        
        // Déclencher l'événement initial pour que les pages se configurent
        setTimeout(() => {
            window.dispatchEvent(new CustomEvent('app-mode-changed', { 
                detail: { mode: isReallyOnline ? 'online' : 'offline', isOnline: isReallyOnline } 
            }));
            console.log(`🔔 [EVENT] Événement initial app-mode-changed déclenché: ${isReallyOnline ? 'ONLINE' : 'OFFLINE'}`);
        }, 100); // Petit délai pour s'assurer que les écouteurs des pages sont installés
    })();
}

// Auto-initialisation si le DOM est déjà chargé
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNetworkIndicator);
} else {
    initNetworkIndicator();
}
