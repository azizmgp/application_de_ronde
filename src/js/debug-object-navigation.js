/**
 * Module de surveillance pour détecter les navigations vers [object Object]
 * À inclure en premier dans toutes les pages pour intercepter la source du bug
 */

console.log('[DEBUG-NAV] Module de surveillance des navigations objet chargé');

// 1. Proxy sur window.location pour capturer les assignations d'objets
const originalLocation = window.location;
let locationProxyInstalled = false;

function installLocationProxy() {
    if (locationProxyInstalled) return;
    locationProxyInstalled = true;
    
    // Intercepter les assignations à href
    let originalHref = originalLocation.href;
    
    Object.defineProperty(window.location, 'href', {
        get: function() {
            return originalHref;
        },
        set: function(value) {
            const valueType = typeof value;
            if (valueType !== 'string') {
                console.error('[DEBUG-NAV] CAPTURE! Tentative d\'assignation non-string à location.href:', {
                    value: value,
                    type: valueType,
                    stack: new Error().stack
                });
                // Bloquer la navigation invalide
                return;
            }
            if (String(value).includes('[object Object]')) {
                console.error('[DEBUG-NAV] CAPTURE! Navigation vers [object Object] bloquée:', {
                    value: value,
                    stack: new Error().stack
                });
                return;
            }
            // Navigation valide
            originalHref = value;
            originalLocation.href = value;
        }
    });
    
    // Intercepter assign et replace
    const originalAssign = originalLocation.assign;
    const originalReplace = originalLocation.replace;
    
    window.location.assign = function(url) {
        const urlType = typeof url;
        if (urlType !== 'string') {
            console.error('[DEBUG-NAV] CAPTURE! location.assign avec non-string:', {
                url: url,
                type: urlType,
                stack: new Error().stack
            });
            return;
        }
        if (String(url).includes('[object Object]')) {
            console.error('[DEBUG-NAV] CAPTURE! location.assign vers [object Object] bloquée:', {
                url: url,
                stack: new Error().stack
            });
            return;
        }
        return originalAssign.call(originalLocation, url);
    };
    
    window.location.replace = function(url) {
        const urlType = typeof url;
        if (urlType !== 'string') {
            console.error('[DEBUG-NAV] CAPTURE! location.replace avec non-string:', {
                url: url,
                type: urlType,
                stack: new Error().stack
            });
            return;
        }
        if (String(url).includes('[object Object]')) {
            console.error('[DEBUG-NAV] CAPTURE! location.replace vers [object Object] bloquée:', {
                url: url,
                stack: new Error().stack
            });
            return;
        }
        return originalReplace.call(originalLocation, url);
    };
    
    console.log('[DEBUG-NAV] Proxy location installé');
}

// 2. Scanner le DOM pour détecter des attributs href/src invalides
function scanDOMForObjectRefs() {
    const problematicElements = [];
    
    // Scanner tous les éléments avec href
    document.querySelectorAll('[href]').forEach(el => {
        const href = el.getAttribute('href');
        if (href && href.includes('[object Object]')) {
            problematicElements.push({
                element: el,
                attribute: 'href',
                value: href,
                tagName: el.tagName,
                outerHTML: (el.outerHTML || '').substring(0, 200) + '...'
            });
        }
    });
    
    // Scanner tous les éléments avec src
    document.querySelectorAll('[src]').forEach(el => {
        const src = el.getAttribute('src');
        if (src && src.includes('[object Object]')) {
            problematicElements.push({
                element: el,
                attribute: 'src',
                value: src,
                tagName: el.tagName,
                outerHTML: (el.outerHTML || '').substring(0, 200) + '...'
            });
        }
    });
    
    if (problematicElements.length > 0) {
        console.error('[DEBUG-NAV] CAPTURE! Éléments DOM avec [object Object] détectés:', problematicElements);
        
        // Corriger automatiquement si possible
        problematicElements.forEach(item => {
            console.warn('[DEBUG-NAV] Suppression attribut invalide:', item.attribute, 'de', item.tagName);
            item.element.removeAttribute(item.attribute);
        });
    }
    
    return problematicElements;
}

// 3. Intercepter les modifications dynamiques du DOM
function installDOMObserver() {
    const observer = new MutationObserver(mutations => {
        mutations.forEach(mutation => {
            if (mutation.type === 'attributes') {
                const target = mutation.target;
                const attrName = mutation.attributeName;
                
                if ((attrName === 'href' || attrName === 'src')) {
                    const attrValue = target.getAttribute(attrName);
                    if (attrValue && attrValue.includes('[object Object]')) {
                        console.error('[DEBUG-NAV] CAPTURE! Attribut DOM modifié avec [object Object]:', {
                            element: target,
                            attribute: attrName,
                            value: attrValue,
                            stack: new Error().stack
                        });
                        // Corriger immédiatement
                        target.removeAttribute(attrName);
                    }
                }
            }
            
            if (mutation.type === 'childList') {
                mutation.addedNodes.forEach(node => {
                    if (node.nodeType === Node.ELEMENT_NODE) {
                        // Scanner les nouveaux éléments ajoutés
                        const href = node.getAttribute && node.getAttribute('href');
                        const src = node.getAttribute && node.getAttribute('src');
                        
                        if (href && href.includes('[object Object]')) {
                            console.error('[DEBUG-NAV] CAPTURE! Nouvel élément avec href [object Object]:', node);
                            node.removeAttribute('href');
                        }
                        
                        if (src && src.includes('[object Object]')) {
                            console.error('[DEBUG-NAV] CAPTURE! Nouvel élément avec src [object Object]:', node);
                            node.removeAttribute('src');
                        }
                        
                        // Scanner récursivement les descendants
                        if (node.querySelectorAll) {
                            node.querySelectorAll('[href*="[object Object]"], [src*="[object Object]"]').forEach(child => {
                                console.error('[DEBUG-NAV] CAPTURE! Descendant avec attribut [object Object]:', child);
                                child.removeAttribute('href');
                                child.removeAttribute('src');
                            });
                        }
                    }
                });
            }
        });
    });
    
    observer.observe(document.body || document.documentElement, {
        attributes: true,
        childList: true,
        subtree: true,
        attributeFilter: ['href', 'src']
    });
    
    console.log('[DEBUG-NAV] Observer DOM installé');
    return observer;
}

// 4. Installation automatique
function initDebugNavigation() {
    console.log('[DEBUG-NAV] Initialisation surveillance navigation...');
    
    // Installer immédiatement le proxy
    installLocationProxy();
    
    // Scanner le DOM initial
    setTimeout(() => {
        const results = scanDOMForObjectRefs();
        console.log('[DEBUG-NAV] Scan DOM initial:', results.length, 'éléments problématiques trouvés');
    }, 100);
    
    // Installer l'observer DOM
    if (document.body) {
        installDOMObserver();
    } else {
        document.addEventListener('DOMContentLoaded', () => {
            installDOMObserver();
            setTimeout(() => {
                const results = scanDOMForObjectRefs();
                console.log('[DEBUG-NAV] Scan DOM après DOMContentLoaded:', results.length, 'éléments problématiques trouvés');
            }, 50);
        });
    }
    
    // Scanner périodiquement (au cas où)
    setInterval(() => {
        const results = scanDOMForObjectRefs();
        if (results.length > 0) {
            console.warn('[DEBUG-NAV] Scan périodique: trouvé', results.length, 'éléments [object Object]');
        }
    }, 5000);
}

// Démarrer immédiatement
initDebugNavigation();

// Exposer pour debug manuel
window.debugNavigation = {
    scanDOM: scanDOMForObjectRefs,
    installProxy: installLocationProxy
};

console.log('[DEBUG-NAV] Module prêt. Utilisez window.debugNavigation pour debug manuel.');

// 5. Intercepter setAttribute global pour href/src non-string ou [object Object]
(function(){
    try {
        const origSetAttr = Element.prototype.setAttribute;
        Element.prototype.setAttribute = function(name, value){
            if ((name === 'href' || name === 'src')) {
                const t = typeof value;
                if (t !== 'string' || String(value).includes('[object Object]')) {
                    console.error('[DEBUG-NAV] CAPTURE! setAttribute', name, 'valeur invalide:', value, 'type=', t, '\nStack:', new Error().stack);
                    if (t === 'object') return; // bloquer
                    if (String(value).includes('[object Object]')) return; // bloquer
                }
            }
            return origSetAttr.call(this, name, value);
        };
        console.log('[DEBUG-NAV] Hook setAttribute installé');
    } catch(e) {
        console.warn('[DEBUG-NAV] Impossible d\'installer le hook setAttribute:', e);
    }
})();

// 6. Intercepter les affectations directes .src / .href sur principaux éléments
(function(){
    const TARGETS = [HTMLImageElement, HTMLScriptElement, HTMLLinkElement, HTMLIFrameElement, HTMLAnchorElement];
    const bad = v => typeof v !== 'string' || v.includes('[object Object]');
    TARGETS.forEach(Ctor => {
        if (!Ctor) return;
        const proto = Ctor.prototype;
        ['src','href'].forEach(prop => {
            if (!(prop in proto)) return;
            const desc = Object.getOwnPropertyDescriptor(proto, prop);
            if (!desc || !desc.configurable) return; // éviter de casser
            const originalSetter = desc.set;
            const originalGetter = desc.get;
            if (!originalSetter || !originalGetter) return;
            Object.defineProperty(proto, prop, {
                configurable: true,
                enumerable: desc.enumerable,
                get(){ return originalGetter.call(this); },
                set(v){
                    if (bad(String(v))) {
                        console.error('[DEBUG-NAV] CAPTURE! affectation '+prop+' invalide sur <'+(this.tagName||'?').toLowerCase()+'>:', v, '\nStack:', new Error().stack);
                        if (typeof v === 'object') return; // bloque
                        if (String(v).includes('[object Object]')) return; // bloque
                    }
                    return originalSetter.call(this, v);
                }
            });
        });
    });
    console.log('[DEBUG-NAV] Hooks setters src/href installés');
})();

// 7. Surveiller appendChild / insertBefore pour détecter éléments déjà pollués
(function(){
    const logIfBad = (el) => {
        try {
            if (!el || el.nodeType !== 1) return; // ELEMENT_NODE
            const h = el.getAttribute && el.getAttribute('href');
            const s = el.getAttribute && el.getAttribute('src');
            if ((h && h.includes('[object Object]')) || (s && s.includes('[object Object]'))) {
                console.error('[DEBUG-NAV] CAPTURE! Élément ajouté avec attribut invalide:', el.outerHTML, '\nStack:', new Error().stack);
                if (h && h.includes('[object Object]')) el.removeAttribute('href');
                if (s && s.includes('[object Object]')) el.removeAttribute('src');
            }
        } catch(_){}
    };
    const nodeProto = Node.prototype;
    ['appendChild','insertBefore','replaceChild'].forEach(fn => {
        const orig = nodeProto[fn];
        if (typeof orig !== 'function') return;
        nodeProto[fn] = function(){
            const result = orig.apply(this, arguments);
            logIfBad(arguments[0]);
            if (arguments[0] && arguments[0].querySelectorAll) {
                arguments[0].querySelectorAll('[href],[src]').forEach(logIfBad);
            }
            return result;
        };
    });
    console.log('[DEBUG-NAV] Hooks appendChild/insertBefore installés');
})();

// 8. Listener global d'erreurs de ressources pour relier à la dernière stack (si possible)
(function(){
    window.addEventListener('error', (e) => {
        const target = e.target || {};
        if (target instanceof HTMLImageElement || target instanceof HTMLScriptElement || target instanceof HTMLLinkElement || target instanceof HTMLIFrameElement) {
            const val = target.src || target.href || '';
            if (val.includes('[object Object]')) {
                console.error('[DEBUG-NAV] ERREUR RESSOURCE vers [object Object]:', val, '\nElement:', target.outerHTML);
            }
        }
    }, true);
})();
