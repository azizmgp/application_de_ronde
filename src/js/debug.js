// Debug et gestion des problèmes de focus/input
class InputDebugger {
    constructor() {
        this.isEnabled = true;
        this.alertStack = []; // Pour tracker les alertes
        this.init();
    }

    init() {
        if (!this.isEnabled) return;
        
        // Écouter les problèmes de focus
        document.addEventListener('focusin', this.handleFocusIn.bind(this), true);
        document.addEventListener('focusout', this.handleFocusOut.bind(this), true);
        
        // Écouter les clics pour détecter les éléments bloqués
        document.addEventListener('click', this.handleClick.bind(this), true);
        
        // Écouter les touches pour détecter les inputs bloqués
        document.addEventListener('keydown', this.handleKeyDown.bind(this), true);
        
        // Intercepter les alertes pour les tracker
        this.interceptAlerts();
        
        // Nettoyer les overlays bloqués
        this.cleanupOverlays();
        
        console.log('[INPUT DEBUG] Debugger initialisé');
    }

    // Intercepter les alertes pour les tracker
    interceptAlerts() {
        const originalAlert = window.alert;
        const originalConfirm = window.confirm;
        const originalPrompt = window.prompt;
        
        window.alert = (message) => {
            console.log('[INPUT DEBUG] 🚨 ALERTE DÉTECTÉE:', message);
            this.alertStack.push({
                type: 'alert',
                message: message,
                timestamp: Date.now()
            });
            
            // Vérifier si c'est une alerte d'office
            if (message.includes('office') || message.includes('Office')) {
                console.log('[INPUT DEBUG] ⚠️ ALERTE OFFICE DÉTECTÉE - Surveillance renforcée activée');
                this.enableEnhancedMonitoring();
            }
            
            const result = originalAlert.call(window, message);
            
            // Après l'alerte, vérifier les inputs
            setTimeout(() => {
                this.checkInputsAfterAlert();
            }, 100);
            
            return result;
        };
        
        window.confirm = (message) => {
            console.log('[INPUT DEBUG] 🚨 CONFIRM DÉTECTÉ:', message);
            this.alertStack.push({
                type: 'confirm',
                message: message,
                timestamp: Date.now()
            });
            
            const result = originalConfirm.call(window, message);
            
            setTimeout(() => {
                this.checkInputsAfterAlert();
            }, 100);
            
            return result;
        };
        
        window.prompt = (message, defaultValue) => {
            console.log('[INPUT DEBUG] 🚨 PROMPT DÉTECTÉ:', message);
            this.alertStack.push({
                type: 'prompt',
                message: message,
                timestamp: Date.now()
            });
            
            const result = originalPrompt.call(window, message, defaultValue);
            
            setTimeout(() => {
                this.checkInputsAfterAlert();
            }, 100);
            
            return result;
        };
    }

    // Activer la surveillance renforcée après une alerte office
    enableEnhancedMonitoring() {
        console.log('[INPUT DEBUG] 🔍 Surveillance renforcée activée');
        
        // Vérifier les inputs toutes les 2 secondes pendant 30 secondes
        let checkCount = 0;
        const maxChecks = 15;
        
        const enhancedCheck = () => {
            if (checkCount >= maxChecks) {
                console.log('[INPUT DEBUG] Surveillance renforcée terminée');
                return;
            }
            
            this.checkInputsAfterAlert();
            checkCount++;
            
            setTimeout(enhancedCheck, 2000);
        };
        
        enhancedCheck();
    }

    // Vérifier les inputs après une alerte
    checkInputsAfterAlert() {
        console.log('[INPUT DEBUG] 🔍 Vérification des inputs après alerte...');
        
        const inputs = document.querySelectorAll('input, textarea, select');
        let blockedInputs = 0;
        
        inputs.forEach(input => {
            if (!this.isElementInteractable(input)) {
                console.warn('[INPUT DEBUG] ⚠️ Input bloqué détecté après alerte:', input);
                blockedInputs++;
                this.fixBlockedElement(input);
            }
        });
        
        if (blockedInputs > 0) {
            console.warn(`[INPUT DEBUG] 🚨 ${blockedInputs} inputs bloqués détectés après alerte - Réparation automatique`);
            this.forceRepairAllInputs();
        } else {
            console.log('[INPUT DEBUG] ✅ Tous les inputs sont fonctionnels après alerte');
        }
    }

    handleFocusIn(event) {
        const target = event.target;
        if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
            console.log('[INPUT DEBUG] Focus sur:', target.tagName, target.id || target.name, target);
            
            // Vérifier si l'élément est bloqué
            if (!this.isElementInteractable(target)) {
                console.warn('[INPUT DEBUG] ⚠️ Élément bloqué détecté:', target);
                this.fixBlockedElement(target);
            }
        }
    }

    handleFocusOut(event) {
        const target = event.target;
        if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
            console.log('[INPUT DEBUG] Perte de focus sur:', target.tagName, target.id || target.name);
        }
    }

    handleClick(event) {
        const target = event.target;
        if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
            console.log('[INPUT DEBUG] Clic sur input:', target.tagName, target.id || target.name);
            
            // Vérifier si le clic fonctionne
            setTimeout(() => {
                if (document.activeElement !== target) {
                    console.warn('[INPUT DEBUG] ⚠️ L\'élément n\'a pas reçu le focus après le clic');
                    this.fixBlockedElement(target);
                }
            }, 100);
        }
    }

    handleKeyDown(event) {
        const target = event.target;
        if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
            // Vérifier si les touches sont bloquées
            if (event.key.length === 1 && !target.readOnly && !target.disabled) {
                console.log('[INPUT DEBUG] Touche pressée:', event.key, 'sur', target.id || target.name);
            }
        }
    }

    isElementInteractable(element) {
        // Vérifier si l'élément est visible et interactable
        const rect = element.getBoundingClientRect();
        const isVisible = rect.width > 0 && rect.height > 0;
        const isNotDisabled = !element.disabled && !element.readOnly;
        const isNotHidden = element.style.display !== 'none' && element.style.visibility !== 'hidden';
        
        // Vérifier s'il y a des éléments qui bloquent
        const blockingElement = this.findBlockingElement(element);
        
        return isVisible && isNotDisabled && isNotHidden && !blockingElement;
    }

    findBlockingElement(element) {
        const rect = element.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        
        // Trouver l'élément à cette position
        const elementAtPoint = document.elementFromPoint(centerX, centerY);
        
        if (elementAtPoint && elementAtPoint !== element && !element.contains(elementAtPoint)) {
            console.warn('[INPUT DEBUG] Élément bloquant trouvé:', elementAtPoint);
            return elementAtPoint;
        }
        
        return null;
    }

    fixBlockedElement(element) {
        console.log('[INPUT DEBUG] Tentative de réparation de l\'élément:', element);
        
        // 1. Forcer le focus
        try {
            element.focus();
            element.click();
        } catch (e) {
            console.error('[INPUT DEBUG] Erreur lors de la réparation:', e);
        }
        
        // 2. Nettoyer les overlays
        this.cleanupOverlays();
        
        // 3. Réinitialiser les styles problématiques
        this.resetProblematicStyles();
    }

    cleanupOverlays() {
        // Nettoyer les modales qui restent ouvertes
        const modals = document.querySelectorAll('.modal-bg, .popup, .overlay');
        modals.forEach(modal => {
            if (modal.style.display === 'flex' || modal.style.display === 'block') {
                const isVisible = window.getComputedStyle(modal).display !== 'none';
                if (isVisible && !modal.classList.contains('active')) {
                    console.log('[INPUT DEBUG] Nettoyage modal orpheline:', modal);
                    modal.style.display = 'none';
                }
            }
        });
        
        // Nettoyer les éléments avec pointer-events problématiques
        const blockingElements = document.querySelectorAll('[style*="pointer-events"]');
        blockingElements.forEach(el => {
            const style = window.getComputedStyle(el);
            if (style.pointerEvents === 'none' && el.offsetParent !== null) {
                console.log('[INPUT DEBUG] Élément avec pointer-events problématique:', el);
                // Ne pas modifier automatiquement, juste logger
            }
        });
    }

    resetProblematicStyles() {
        // Réinitialiser les styles qui peuvent bloquer les inputs
        const inputs = document.querySelectorAll('input, textarea, select');
        inputs.forEach(input => {
            if (input.style.pointerEvents === 'none') {
                console.log('[INPUT DEBUG] Réinitialisation pointer-events pour:', input);
                input.style.pointerEvents = 'auto';
            }
            
            if (input.style.userSelect === 'none') {
                console.log('[INPUT DEBUG] Réinitialisation user-select pour:', input);
                input.style.userSelect = 'auto';
            }
        });
    }

    // Méthode pour forcer la réparation de tous les inputs
    forceRepairAllInputs() {
        console.log('[INPUT DEBUG] Réparation forcée de tous les inputs...');
        
        const inputs = document.querySelectorAll('input, textarea, select');
        inputs.forEach(input => {
            if (!input.disabled && !input.readOnly) {
                // Réinitialiser les styles
                input.style.pointerEvents = 'auto';
                input.style.userSelect = 'auto';
                input.style.opacity = '1';
                
                // S'assurer que l'élément est focusable
                input.tabIndex = input.tabIndex || 0;
            }
        });
        
        this.cleanupOverlays();
        console.log('[INPUT DEBUG] Réparation terminée');
    }

    // Méthode pour diagnostiquer l'état actuel
    diagnoseCurrentState() {
        console.log('[INPUT DEBUG] === DIAGNOSTIC ACTUEL ===');
        
        // Afficher l'historique des alertes
        console.log('[INPUT DEBUG] Historique des alertes:', this.alertStack);
        if (this.alertStack.length > 0) {
            console.log('[INPUT DEBUG] Dernière alerte:', this.alertStack[this.alertStack.length - 1]);
        }
        
        const inputs = document.querySelectorAll('input, textarea, select');
        console.log('[INPUT DEBUG] Nombre total d\'inputs:', inputs.length);
        
        inputs.forEach((input, index) => {
            const rect = input.getBoundingClientRect();
            const isVisible = rect.width > 0 && rect.height > 0;
            const isDisabled = input.disabled || input.readOnly;
            const style = window.getComputedStyle(input);
            
            console.log(`[INPUT DEBUG] Input ${index + 1}:`, {
                tag: input.tagName,
                id: input.id || 'pas d\'id',
                name: input.name || 'pas de name',
                visible: isVisible,
                disabled: isDisabled,
                pointerEvents: style.pointerEvents,
                userSelect: style.userSelect,
                display: style.display,
                position: style.position,
                zIndex: style.zIndex
            });
        });
        
        // Vérifier les modales ouvertes
        const modals = document.querySelectorAll('.modal-bg, .popup, .overlay');
        const openModals = Array.from(modals).filter(modal => {
            const style = window.getComputedStyle(modal);
            return style.display !== 'none';
        });
        
        console.log('[INPUT DEBUG] Modales ouvertes:', openModals.length);
        openModals.forEach((modal, index) => {
            console.log(`[INPUT DEBUG] Modale ${index + 1}:`, modal.className, modal.id);
        });
        
        console.log('[INPUT DEBUG] === FIN DIAGNOSTIC ===');
    }

    // Méthode pour afficher l'historique des alertes
    showAlertHistory() {
        console.log('[INPUT DEBUG] === HISTORIQUE DES ALERTES ===');
        if (this.alertStack.length === 0) {
            console.log('[INPUT DEBUG] Aucune alerte enregistrée');
        } else {
            this.alertStack.forEach((alert, index) => {
                const time = new Date(alert.timestamp).toLocaleTimeString();
                console.log(`[INPUT DEBUG] Alerte ${index + 1} (${time}):`, {
                    type: alert.type,
                    message: alert.message
                });
            });
        }
        console.log('[INPUT DEBUG] === FIN HISTORIQUE ===');
    }

    // Méthode pour nettoyer l'historique des alertes
    clearAlertHistory() {
        this.alertStack = [];
        console.log('[INPUT DEBUG] Historique des alertes nettoyé');
    }
}

// Initialiser le debugger
let inputDebugger = null;

// Fonction pour activer/désactiver le debug
function toggleInputDebug() {
    if (inputDebugger) {
        inputDebugger.isEnabled = !inputDebugger.isEnabled;
        console.log('[INPUT DEBUG] Debug', inputDebugger.isEnabled ? 'activé' : 'désactivé');
    } else {
        inputDebugger = new InputDebugger();
        console.log('[INPUT DEBUG] Debugger créé et activé');
    }
}

// Fonction pour forcer la réparation
function repairAllInputs() {
    if (inputDebugger) {
        inputDebugger.forceRepairAllInputs();
    } else {
        console.log('[INPUT DEBUG] Debugger non initialisé');
    }
}

// Fonction pour diagnostiquer
function diagnoseInputs() {
    if (inputDebugger) {
        inputDebugger.diagnoseCurrentState();
    } else {
        console.log('[INPUT DEBUG] Debugger non initialisé');
    }
}

// Fonction pour afficher l'historique des alertes
function showAlertHistory() {
    if (inputDebugger) {
        inputDebugger.showAlertHistory();
    } else {
        console.log('[INPUT DEBUG] Debugger non initialisé');
    }
}

// Fonction pour nettoyer l'historique des alertes
function clearAlertHistory() {
    if (inputDebugger) {
        inputDebugger.clearAlertHistory();
    } else {
        console.log('[INPUT DEBUG] Debugger non initialisé');
    }
}

// Fonction pour tester une alerte office
function testOfficeAlert() {
    console.log('[INPUT DEBUG] Test d\'alerte office...');
    alert('Test alerte office - les inputs devraient être vérifiés après');
}

// Exposer les fonctions globalement pour debug
window.toggleInputDebug = toggleInputDebug;
window.repairAllInputs = repairAllInputs;
window.diagnoseInputs = diagnoseInputs;
window.showAlertHistory = showAlertHistory;
window.clearAlertHistory = clearAlertHistory;
window.testOfficeAlert = testOfficeAlert;

// Initialiser automatiquement en mode développement
// Vérifier si on est en mode développement (détection sécurisée pour Electron)
const isDevelopment = window.location.protocol === 'file:' || window.location.hostname === 'localhost';
if (isDevelopment) {
    document.addEventListener('DOMContentLoaded', () => {
        inputDebugger = new InputDebugger();
        console.log('[INPUT DEBUG] Debugger automatiquement activé en mode développement');
        console.log('[INPUT DEBUG] Commandes disponibles:');
        console.log('[INPUT DEBUG] - toggleInputDebug() : Activer/désactiver le debug');
        console.log('[INPUT DEBUG] - repairAllInputs() : Forcer la réparation');
        console.log('[INPUT DEBUG] - diagnoseInputs() : Diagnostiquer l\'état actuel');
        console.log('[INPUT DEBUG] - showAlertHistory() : Afficher l\'historique des alertes');
        console.log('[INPUT DEBUG] - clearAlertHistory() : Nettoyer l\'historique des alertes');
        console.log('[INPUT DEBUG] - testOfficeAlert() : Tester une alerte office');
    });
}
