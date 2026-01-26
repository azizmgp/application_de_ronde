// Test de debug pour vérifier le carousel Vue 3D dans le navigateur
console.log('🔍 [DEBUG CAROUSEL] Démarrage du test...');

// Créer un conteneur de test
const testContainer = document.createElement('div');
testContainer.id = 'test-carousel-container';
testContainer.style.cssText = `
    position: fixed;
    top: 50px;
    left: 50px;
    width: 400px;
    height: 300px;
    border: 2px solid #007bff;
    background: white;
    z-index: 9999;
    padding: 20px;
    border-radius: 8px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
`;

testContainer.innerHTML = `
    <h3 style="margin: 0 0 15px 0; color: #007bff;">🧪 Test Carousel Vue 3D</h3>
    <div id="test-carousel" style="width: 100%; height: 200px; border: 1px solid #ddd; border-radius: 4px;">
        <div style="display: flex; align-items: center; justify-content: center; height: 100%; color: #666;">
            ⏳ Chargement...
        </div>
    </div>
    <button id="test-close" style="margin-top: 10px; padding: 5px 10px; background: #dc3545; color: white; border: none; border-radius: 4px; cursor: pointer;">
        Fermer Test
    </button>
`;

document.body.appendChild(testContainer);

// Bouton pour fermer le test
document.getElementById('test-close').addEventListener('click', () => {
    document.body.removeChild(testContainer);
});

// Fonction de test
async function testCarousel() {
    const testCarouselDiv = document.getElementById('test-carousel');
    
    // Récupérer l'ID du type de ronde actuel depuis localStorage
    let typeRondeId = null;
    try {
        const typeRonde = JSON.parse(localStorage.getItem('rondeActuelleType') || '{}');
        if (typeRonde && typeRonde.id) {
            typeRondeId = typeRonde.id;
        }
    } catch (e) {}
    
    if (!typeRondeId) {
        typeRondeId = localStorage.getItem('typeRondeId');
    }
    
    // Utiliser le type 28 pour le test (qui a des images multiples)
    if (!typeRondeId) {
        typeRondeId = 28;
    }
    
    const etapeNumber = 1;
    
    console.log(`🧪 [DEBUG CAROUSEL] Test avec type ${typeRondeId}, étape ${etapeNumber}`);
    
    try {
        testCarouselDiv.innerHTML = `
            <div style="display: flex; align-items: center; justify-content: center; height: 100%; color: #007bff;">
                <i class="fas fa-spinner fa-spin"></i> Chargement du carousel...
            </div>
        `;
        
        const result = await (window.electron ? window.electron.invoke('get-etape-vue3d-carousel', { 
            typeId: typeRondeId,
            etapeNumber: etapeNumber
        }) : Promise.reject(new Error('API electron non disponible')));
        
        console.log('🧪 [DEBUG CAROUSEL] Résultat IPC:', result);
        
        if (result.success && result.images && result.images.length > 0) {
            console.log(`🧪 [DEBUG CAROUSEL] ${result.images.length} image(s) reçue(s)`);
            
            // Créer le carousel de test
            const carouselHTML = `
                <div style="position: relative; width: 100%; height: 100%; background: #f8f9fa; border-radius: 4px; overflow: hidden;">
                    <div style="position: relative; width: 100%; height: 150px;">
                        ${result.images.map((image, index) => `
                            <div style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: ${index === 0 ? 'flex' : 'none'}; align-items: center; justify-content: center; background: white;" data-slide="${index}">
                                <img src="${image.url}" 
                                     style="max-width: 100%; max-height: 100%; object-fit: contain;" 
                                     alt="${image.filename}"
                                     onerror="this.parentElement.innerHTML='<div style=\\'color: red;\\'>❌ Erreur chargement</div>'">
                            </div>
                        `).join('')}
                    </div>
                    
                    ${result.images.length > 1 ? `
                        <div style="position: absolute; bottom: 10px; left: 50%; transform: translateX(-50%); display: flex; gap: 5px;">
                            ${result.images.map((_, index) => `
                                <div style="width: 8px; height: 8px; border-radius: 50%; background: ${index === 0 ? '#007bff' : '#ccc'}; cursor: pointer;" data-dot="${index}"></div>
                            `).join('')}
                        </div>
                        
                        <div style="position: absolute; top: 50%; left: 5px; transform: translateY(-50%); background: rgba(0,0,0,0.5); color: white; padding: 5px 8px; border-radius: 50%; cursor: pointer; font-size: 12px;" id="prev-test">‹</div>
                        <div style="position: absolute; top: 50%; right: 5px; transform: translateY(-50%); background: rgba(0,0,0,0.5); color: white; padding: 5px 8px; border-radius: 50%; cursor: pointer; font-size: 12px;" id="next-test">›</div>
                        
                        <div style="position: absolute; top: 5px; right: 5px; background: rgba(0,0,0,0.7); color: white; padding: 2px 6px; border-radius: 3px; font-size: 11px;">
                            1 / ${result.images.length}
                        </div>
                    ` : ''}
                </div>
            `;
            
            testCarouselDiv.innerHTML = carouselHTML;
            
            // Ajouter la navigation simple
            if (result.images.length > 1) {
                let currentIndex = 0;
                
                function updateSlide() {
                    // Cacher toutes les slides
                    testCarouselDiv.querySelectorAll('[data-slide]').forEach((slide, index) => {
                        slide.style.display = index === currentIndex ? 'flex' : 'none';
                    });
                    
                    // Mettre à jour les dots
                    testCarouselDiv.querySelectorAll('[data-dot]').forEach((dot, index) => {
                        dot.style.background = index === currentIndex ? '#007bff' : '#ccc';
                    });
                    
                    // Mettre à jour le compteur
                    const counter = testCarouselDiv.querySelector('div[style*="top: 5px"]');
                    if (counter) {
                        counter.textContent = `${currentIndex + 1} / ${result.images.length}`;
                    }
                }
                
                // Navigation précédent/suivant
                const prevBtn = testCarouselDiv.querySelector('#prev-test');
                const nextBtn = testCarouselDiv.querySelector('#next-test');
                
                if (prevBtn) {
                    prevBtn.addEventListener('click', () => {
                        if (currentIndex > 0) {
                            currentIndex--;
                            updateSlide();
                        }
                    });
                }
                
                if (nextBtn) {
                    nextBtn.addEventListener('click', () => {
                        if (currentIndex < result.images.length - 1) {
                            currentIndex++;
                            updateSlide();
                        }
                    });
                }
                
                // Navigation par dots
                testCarouselDiv.querySelectorAll('[data-dot]').forEach((dot, index) => {
                    dot.addEventListener('click', () => {
                        currentIndex = index;
                        updateSlide();
                    });
                });
            }
            
        } else {
            testCarouselDiv.innerHTML = `
                <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; color: #dc3545;">
                    <div style="font-size: 24px; margin-bottom: 10px;">❌</div>
                    <div>Aucune image Vue 3D</div>
                    <small style="color: #666; margin-top: 5px;">${result.error || 'Pas d\'images configurées'}</small>
                </div>
            `;
        }
        
    } catch (error) {
        console.error('🧪 [DEBUG CAROUSEL] Erreur:', error);
        testCarouselDiv.innerHTML = `
            <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; color: #dc3545;">
                <div style="font-size: 24px; margin-bottom: 10px;">⚠️</div>
                <div>Erreur de chargement</div>
                <small style="color: #666; margin-top: 5px;">${error.message}</small>
            </div>
        `;
    }
}

// Démarrer le test
testCarousel();
