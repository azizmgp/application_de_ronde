/**
 * Service de validation des fichiers Excel pour les types de rondes
 * Valide la structure et le contenu des templates Excel
 */

const XLSX = require('xlsx');

class ExcelValidationService {
    constructor() {
        this.errors = [];
        this.warnings = [];
    }

    /**
     * Valide un fichier Excel complet
     * @param {Object} workbook - Workbook XLSX
     * @returns {Object} - Résultat de validation avec erreurs et avertissements
     */
    validateExcelFile(workbook) {
        this.errors = [];
        this.warnings = [];

        console.log('[VALIDATION] Début de la validation du fichier Excel...');

        // 1. Validation des feuilles requises
        this.validateRequiredSheets(workbook);

        // 2. Validation de chaque feuille
        this.validateConfigurationSheet(workbook);
        this.validateEtapesSheet(workbook);
        this.validateVerificationsSheet(workbook);

        const result = {
            isValid: this.errors.length === 0,
            errors: this.errors,
            warnings: this.warnings,
            summary: this.generateSummary()
        };

        console.log('[VALIDATION] Résultat:', result);
        return result;
    }

    /**
     * Valide la présence des feuilles requises
     */
    validateRequiredSheets(workbook) {
        const requiredSheets = ['Configuration', 'Etapes', 'Verifications'];
        const existingSheets = workbook.SheetNames;

        requiredSheets.forEach(sheetName => {
            const found = existingSheets.find(name => 
                name.trim().toLowerCase() === sheetName.toLowerCase()
            );
            
            if (!found) {
                this.errors.push(`Feuille '${sheetName}' manquante`);
            }
        });
    }

    /**
     * Valide la feuille Configuration
     */
    validateConfigurationSheet(workbook) {
        const configSheet = this.findSheet(workbook, 'Configuration');
        if (!configSheet) return;

        const data = XLSX.utils.sheet_to_json(configSheet);
        
        if (data.length === 0) {
            this.errors.push("Feuille 'Configuration' vide");
            return;
        }

        // Vérifier les colonnes requises
        const requiredColumns = ['Parametre', 'Valeur'];
        const alternativeColumns = {
            'Parametre': ['Paramètre', 'parametre', 'paramètre'],
            'Valeur': ['valeur', 'VALEUR']
        };

        const firstRow = data[0];
        const existingColumns = Object.keys(firstRow);

        requiredColumns.forEach(column => {
            const found = existingColumns.find(col => 
                col === column || 
                alternativeColumns[column]?.includes(col)
            );
            
            if (!found) {
                this.errors.push(`Colonne '${column}' manquante dans la feuille 'Configuration'`);
            }
        });

        // Vérifier les paramètres requis
        const requiredParams = ['plan_general', 'titre_ronde'];
        const paramValues = {};
        
        data.forEach(row => {
            const param = row.Parametre || row.Paramètre || row.parametre || row.paramètre;
            const value = row.Valeur || row.valeur || row.VALEUR;
            if (param && value) {
                paramValues[param] = value;
            }
        });

        requiredParams.forEach(param => {
            if (!paramValues[param]) {
                this.errors.push(`Paramètre '${param}' manquant dans la feuille 'Configuration'`);
            }
        });
    }

    /**
     * Valide la feuille Etapes
     */
    validateEtapesSheet(workbook) {
        const etapesSheet = this.findSheet(workbook, 'Etapes');
        if (!etapesSheet) return;

        const data = XLSX.utils.sheet_to_json(etapesSheet);
        
        if (data.length === 0) {
            this.errors.push("Feuille 'Etapes' vide");
            return;
        }

        // Vérifier les colonnes requises
        const requiredColumns = ['numero', 'titre'];
        const alternativeColumns = {
            'numero': ['Numero', 'Numéro', 'NUMERO', 'numero'],
            'titre': ['Titre', 'TITRE', 'titre']
        };

        const firstRow = data[0];
        const existingColumns = Object.keys(firstRow);

        requiredColumns.forEach(column => {
            const found = existingColumns.find(col => 
                col === column || 
                alternativeColumns[column]?.includes(col)
            );
            
            if (!found) {
                this.errors.push(`Colonne '${column}' manquante dans la feuille 'Etapes'`);
            }
        });

        // Vérifier les données
        data.forEach((row, index) => {
            const numero = row.numero || row.Numero || row.Numéro || row.NUMERO;
            const titre = row.titre || row.Titre || row.TITRE;

            if (!numero || isNaN(Number(numero))) {
                this.errors.push(`Ligne ${index + 2}: Numéro d'étape manquant ou invalide`);
            }

            if (!titre || titre.trim() === '') {
                this.errors.push(`Ligne ${index + 2}: Titre d'étape manquant`);
            }
        });
    }

    /**
     * Valide la feuille Verifications
     */
    validateVerificationsSheet(workbook) {
        const verificationsSheet = this.findSheet(workbook, 'Verifications');
        if (!verificationsSheet) return;

        const data = XLSX.utils.sheet_to_json(verificationsSheet);
        
        if (data.length === 0) {
            this.errors.push("Feuille 'Verifications' vide");
            return;
        }

        // Vérifier les colonnes requises
        const requiredColumns = ['etape_numero', 'question_numero', 'titre'];
        const alternativeColumns = {
            'etape_numero': ['Etape', 'etape', 'ETAPE'],
            'question_numero': ['verification_numero', 'Code', 'code', 'CODE'],
            'titre': ['Question', 'question', 'QUESTION']
        };

        const firstRow = data[0];
        const existingColumns = Object.keys(firstRow);

        requiredColumns.forEach(column => {
            const found = existingColumns.find(col => 
                col === column || 
                alternativeColumns[column]?.includes(col)
            );
            
            if (!found) {
                this.errors.push(`Colonne '${column}' manquante dans la feuille 'Verifications'`);
            }
        });

        // Vérifier les données
        data.forEach((row, index) => {
            const etapeNumero = row.etape_numero || row.Etape || row.etape;
            const questionNumero = row.question_numero || row.verification_numero || row.Code || row.code;
            const titre = row.titre || row.Question || row.question;

            if (!etapeNumero || isNaN(Number(etapeNumero))) {
                this.errors.push(`Ligne ${index + 2}: Numéro d'étape manquant ou invalide`);
            }

            if (!questionNumero || isNaN(Number(questionNumero))) {
                this.errors.push(`Ligne ${index + 2}: Numéro de question manquant ou invalide`);
            }

            if (!titre || titre.trim() === '') {
                this.errors.push(`Ligne ${index + 2}: Titre de question manquant`);
            }
        });
    }

    /**
     * Trouve une feuille par nom (insensible à la casse)
     */
    findSheet(workbook, sheetName) {
        const found = workbook.SheetNames.find(name => 
            name.trim().toLowerCase() === sheetName.toLowerCase()
        );
        return found ? workbook.Sheets[found] : null;
    }

    /**
     * Génère un résumé de la validation
     */
    generateSummary() {
        const totalIssues = this.errors.length + this.warnings.length;
        
        if (this.errors.length === 0 && this.warnings.length === 0) {
            return "✅ Fichier Excel valide - Aucune erreur détectée";
        }
        
        let summary = `❌ ${this.errors.length} erreur(s) détectée(s)`;
        if (this.warnings.length > 0) {
            summary += `, ⚠️ ${this.warnings.length} avertissement(s)`;
        }
        
        return summary;
    }
}

module.exports = ExcelValidationService;
