use serde::{Deserialize, Serialize};

const GUIDES_JSON: &str = include_str!("../../data/guides.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuideQuiz {
    pub prompt: String,
    pub solution: String,
    pub hint: String,
    pub explanation: String,
    #[serde(default)]
    pub wrong_feedback: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuideStep {
    pub heading: String,
    pub fen: String,
    pub body: String,
    pub arrows: Vec<[String; 2]>,
    pub highlight: Vec<String>,
    #[serde(default)]
    pub quiz: Option<GuideQuiz>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuideDoc {
    pub id: String,
    pub category: String, // "opening" | "middlegame" | "endgame"
    pub title: String,
    pub level: String,
    pub summary: String,
    #[serde(default)]
    pub orientation: Option<String>,
    pub steps: Vec<GuideStep>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuideSummary {
    pub id: String,
    pub category: String,
    pub title: String,
    pub level: String,
    pub summary: String,
    pub step_count: usize,
    pub quiz_count: usize,
}

pub struct GuideLibrary {
    docs: Vec<GuideDoc>,
}

impl Default for GuideLibrary {
    fn default() -> Self {
        Self::load()
    }
}

impl GuideLibrary {
    pub fn load() -> Self {
        let docs: Vec<GuideDoc> = serde_json::from_str(GUIDES_JSON).unwrap_or_default();
        Self { docs }
    }

    pub fn summaries(&self) -> Vec<GuideSummary> {
        self.docs
            .iter()
            .map(|d| GuideSummary {
                id: d.id.clone(),
                category: d.category.clone(),
                title: d.title.clone(),
                level: d.level.clone(),
                summary: d.summary.clone(),
                step_count: d.steps.len(),
                quiz_count: d.steps.iter().filter(|s| s.quiz.is_some()).count(),
            })
            .collect()
    }

    pub fn get(&self, id: &str) -> Option<GuideDoc> {
        self.docs.iter().find(|d| d.id == id).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chess_core::{apply_uci, parse_fen};

    #[test]
    fn all_guide_fens_are_valid_chess_positions() {
        let lib = GuideLibrary::load();
        assert!(lib.docs.len() >= 6);
        for doc in &lib.docs {
            for step in &doc.steps {
                let pos = parse_fen(&step.fen).unwrap_or_else(|e| {
                    panic!("Invalid FEN in guide {} ({}): {e}", doc.id, step.heading)
                });
                if let Some(quiz) = &step.quiz {
                    apply_uci(&pos, &quiz.solution).unwrap_or_else(|e| {
                        panic!(
                            "Illegal quiz solution {} in guide {} ({}): {e}",
                            quiz.solution, doc.id, step.heading
                        )
                    });
                }
            }
        }
    }
}
