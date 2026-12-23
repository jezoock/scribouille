//! Which model Ollama runs: the first one of `ollama list`, the last one that the user changed, that is on this machine and
//! writes.

/// The models of `ollama list` that are on this machine, in its order.
///
/// ```text
/// NAME               ID              SIZE      MODIFIED
/// mistral:latest     f974a74358d6    4.1 GB    2 days ago
/// big:cloud          0a1b2c3d4e5f    -         3 days ago
/// ```
pub fn models(list: &str) -> Vec<&str> {
    let lines = list.lines().map(|line| line.split_whitespace().collect::<Vec<_>>());
    lines
        .skip_while(|columns| columns.first() != Some(&"NAME"))
        .skip(1)
        .filter_map(|columns| match columns[..] {
            // A model without a size runs on the servers of Ollama: the text would leave this machine.
            [name, _, size, ..] if size != "-" && is_name(name) => Some(name),
            _ => None,
        })
        .collect()
}

/// The name becomes an argument.
fn is_name(name: &str) -> bool {
    let is_allowed = |char: char| char.is_ascii_alphanumeric() || "._:/@-".contains(char);
    name.starts_with(|first: char| first.is_ascii_alphanumeric()) && name.chars().all(is_allowed)
}

/// Whether `ollama show` describes a model that writes: others only turn a text into numbers, or draw.
pub fn can_write(description: &str) -> bool {
    let mut lines = description
        .lines()
        .skip_while(|line| line.trim() != "Capabilities")
        .skip(1);
    let capabilities: Vec<&str> = lines
        .by_ref()
        .map(str::trim)
        .take_while(|line| !line.is_empty())
        .collect();
    // The first versions had no such section.
    capabilities.is_empty() || (capabilities.contains(&"completion") && !capabilities.contains(&"embedding"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn llm_2_ollama_runs_a_model_of_this_machine() {
        let list = "NAME                       ID              SIZE      MODIFIED     \n\
            big:480b-cloud             0a1b2c3d4e5f    -         3 hours ago     \n\
            hf.co/a/B_c-GGUF:Q4_K_M    f974a74358d6    4.1 GB    2 days ago      \n\
            --help                     f974a74358d6    4.1 GB    2 days ago      \n\
            mistral:latest             f974a74358d6    4.1 GB    2 weeks ago     \n";
        assert_eq!(models(list), ["hf.co/a/B_c-GGUF:Q4_K_M", "mistral:latest"]);
        assert!(models("NAME    ID    SIZE    MODIFIED \n").is_empty());
        assert!(models("").is_empty());
    }

    #[test]
    fn llm_2_ollama_runs_a_model_that_writes() {
        let show = |capabilities: &str| {
            format!("  Model\n    architecture        bert    \n    context length      8192    \n\n{capabilities}  License\n    MIT\n")
        };
        assert!(can_write(&show(
            "  Capabilities\n    completion    \n    tools         \n\n"
        )));
        assert!(!can_write(&show("  Capabilities\n    embedding    \n\n")));
        assert!(!can_write(&show("  Capabilities\n    image    \n\n")));
        assert!(can_write(&show("")));
    }
}
