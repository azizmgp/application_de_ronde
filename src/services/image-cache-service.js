/**
 * Service de cache d'images ultra-rapide pour l'application de rondes
 * Optimisé pour gérer 100+ images avec performance maximale
 */
class ImageCacheService {
    constructor() {
        this.cache = new Map();
        this.preloadQueue = [];
        this.maxCacheSize = 200 * 1024 * 1024; // 200 MB max
        this.currentCacheSize = 0;
        this.cacheTimeout = 30 * 60 * 1000; // 30 minutes
        this.preloadInProgress = false;
        this.stats = {
            hits: 0,
            misses: 0,
            preloadCount: 0,
            totalLoadTime: 0
        };
    }

    /**
     * Precharge toutes les images d'un type de ronde en arrière-plan
     */
    async preloadTypeImages(typeId, rondeConfig) {
        console.log(`[IMAGE CACHE] 🚀 Préchargement des images pour type ${typeId}`);
        const startTime = Date.now();
        
        this.preloadInProgress = true;
        
        try {
            const promises = [];
            
            // 1. Précharger le plan général
            promises.push(this.preloadImage('plan_general', typeId, 0, 'plan_general'));
            
            // 2. Précharger toutes les images d'étapes
            if (rondeConfig && rondeConfig.etapes) {
                for (const etape of rondeConfig.etapes) {
                    const etapeNum = etape.numero || etape.Numero;
                    
                    // Plan détaillé
                    if (etape.image_plan || etape.Image_plan) {
                        promises.push(this.preloadImage('plan_detaille', typeId, etapeNum, 'plan_detaille'));
                    }
                    
                    // Vue équipement
                    if (etape.image_equipement || etape.image_3d || etape.Image_equipement || etape.Image_3d) {
                        promises.push(this.preloadImage('vue_3d', typeId, etapeNum, 'vue_3d'));
                    }
                }
            }
            
            // Exécuter tous les préchargements en parallèle
            await Promise.allSettled(promises);
            
            const loadTime = Date.now() - startTime;
            this.stats.preloadCount++;
            this.stats.totalLoadTime += loadTime;
            
            console.log(`[IMAGE CACHE] ✅ Préchargement terminé en ${loadTime}ms (${promises.length} images)`);
            
        } catch (error) {
            console.error('[IMAGE CACHE] ❌ Erreur préchargement:', error);
        } finally {
            this.preloadInProgress = false;
        }
    }

    /**
     * Précharge une image spécifique
     */
    async preloadImage(imageType, typeId, etapeNumber, cacheKey) {
        try {
            const { ipcRenderer } = require('electron');
            
            const result = await ipcRenderer.invoke('get-etape-image', {
                typeId,
                etapeNumber,
                imageType
            });
            
            if (result && result.success && result.base64) {
                const imageUrl = `data:${result.mimeType};base64,${result.base64}`;
                this.setCache(cacheKey, typeId, etapeNumber, imageUrl, result.base64.length);
                return true;
            }
            
        } catch (error) {
            console.warn(`[IMAGE CACHE] Erreur préchargement ${cacheKey}:`, error);
        }
        
        return false;
    }

    /**
     * Récupère une image depuis le cache ou la charge si nécessaire
     */
    async getImage(imageType, typeId, etapeNumber) {
        const cacheKey = this.getCacheKey(imageType, typeId, etapeNumber);
        
        // Vérifier le cache d'abord
        const cached = this.getFromCache(cacheKey);
        if (cached) {
            this.stats.hits++;
            console.log(`[IMAGE CACHE] 🎯 HIT: ${cacheKey}`);
            return cached.imageUrl;
        }
        
        this.stats.misses++;
        console.log(`[IMAGE CACHE] 💭 MISS: ${cacheKey}, chargement...`);
        
        // Charger l'image
        try {
            const { ipcRenderer } = require('electron');
            
            const result = await ipcRenderer.invoke('get-etape-image', {
                typeId,
                etapeNumber,
                imageType
            });
            
            if (result && result.success && result.base64) {
                const imageUrl = `data:${result.mimeType};base64,${result.base64}`;
                this.setCache(cacheKey, typeId, etapeNumber, imageUrl, result.base64.length);
                return imageUrl;
            }
            
        } catch (error) {
            console.error(`[IMAGE CACHE] Erreur chargement ${cacheKey}:`, error);
        }
        
        return null;
    }

    /**
     * Récupère le plan général (cas spécial)
     */
    async getPlanGeneral(typeId) {
        const cacheKey = this.getCacheKey('plan_general', typeId, 0);
        
        const cached = this.getFromCache(cacheKey);
        if (cached) {
            this.stats.hits++;
            return cached.imageUrl;
        }
        
        this.stats.misses++;
        
        try {
            const { ipcRenderer } = require('electron');
            
            const result = await ipcRenderer.invoke('get-plan-general-image', typeId);
            
            if (result && result.success && result.base64) {
                const imageUrl = `data:${result.mimeType};base64,${result.base64}`;
                this.setCache(cacheKey, typeId, 0, imageUrl, result.base64.length);
                return imageUrl;
            }
            
        } catch (error) {
            console.error(`[IMAGE CACHE] Erreur plan général ${typeId}:`, error);
        }
        
        return null;
    }

    /**
     * Ajoute une image au cache
     */
    setCache(cacheKey, typeId, etapeNumber, imageUrl, sizeBytes) {
        // Nettoyer le cache si trop plein
        this.cleanupCache(sizeBytes);
        
        this.cache.set(cacheKey, {
            typeId,
            etapeNumber,
            imageUrl,
            sizeBytes,
            timestamp: Date.now()
        });
        
        this.currentCacheSize += sizeBytes;
        console.log(`[IMAGE CACHE] 💾 Cached: ${cacheKey} (${this.formatSize(sizeBytes)})`);
    }

    /**
     * Récupère depuis le cache
     */
    getFromCache(cacheKey) {
        const cached = this.cache.get(cacheKey);
        
        if (cached && (Date.now() - cached.timestamp) < this.cacheTimeout) {
            return cached;
        }
        
        // Nettoie les entrées expirées
        if (cached) {
            this.cache.delete(cacheKey);
            this.currentCacheSize -= cached.sizeBytes;
        }
        
        return null;
    }

    /**
     * Nettoie le cache si nécessaire
     */
    cleanupCache(newItemSize) {
        if (this.currentCacheSize + newItemSize <= this.maxCacheSize) {
            return;
        }
        
        console.log('[IMAGE CACHE] 🧹 Nettoyage du cache...');
        
        // Convertir en array et trier par timestamp (plus anciens en premier)
        const entries = Array.from(this.cache.entries())
            .sort((a, b) => a[1].timestamp - b[1].timestamp);
        
        // Supprimer les plus anciens jusqu'à avoir assez de place
        for (const [key, value] of entries) {
            this.cache.delete(key);
            this.currentCacheSize -= value.sizeBytes;
            
            if (this.currentCacheSize + newItemSize <= this.maxCacheSize) {
                break;
            }
        }
        
        console.log(`[IMAGE CACHE] ✅ Cache nettoyé: ${this.formatSize(this.currentCacheSize)}`);
    }

    /**
     * Génère une clé de cache
     */
    getCacheKey(imageType, typeId, etapeNumber) {
        return `${imageType}_${typeId}_${etapeNumber}`;
    }

    /**
     * Formate la taille en Mo/Ko
     */
    formatSize(bytes) {
        if (bytes > 1024 * 1024) {
            return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
        }
        return `${(bytes / 1024).toFixed(2)} KB`;
    }

    /**
     * Vide complètement le cache
     */
    clearAll() {
        this.cache.clear();
        this.currentCacheSize = 0;
        console.log('[IMAGE CACHE] 🗑️ Cache vidé complètement');
    }

    /**
     * Vide le cache pour un type de ronde spécifique
     */
    clearTypeCache(typeId) {
        const keysToDelete = [];
        
        for (const [key, value] of this.cache.entries()) {
            if (value.typeId === typeId) {
                keysToDelete.push(key);
                this.currentCacheSize -= value.sizeBytes;
            }
        }
        
        keysToDelete.forEach(key => this.cache.delete(key));
        console.log(`[IMAGE CACHE] 🗑️ Cache vidé pour type ${typeId}`);
    }

    /**
     * Statistiques du cache
     */
    getStats() {
        const hitRate = this.stats.hits + this.stats.misses > 0 
            ? (this.stats.hits / (this.stats.hits + this.stats.misses) * 100).toFixed(1)
            : 0;
        
        return {
            ...this.stats,
            hitRate: `${hitRate}%`,
            cacheSize: this.formatSize(this.currentCacheSize),
            itemCount: this.cache.size,
            avgLoadTime: this.stats.preloadCount > 0 
                ? `${(this.stats.totalLoadTime / this.stats.preloadCount).toFixed(0)}ms`
                : '0ms'
        };
    }
}

// Instance singleton
let imageCacheInstance = null;

function getImageCache() {
    if (!imageCacheInstance) {
        imageCacheInstance = new ImageCacheService();
    }
    return imageCacheInstance;
}

module.exports = {
    ImageCacheService,
    getImageCache
}; 