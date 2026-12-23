//! Lossless, multi-line, span-preserving Clean-TikZ CST parser and patch planner.
//!
//! This module performs bounded, zero-regex byte scanning over TikZ/LaTeX sources.
//! Parsing is strictly read-only and never reformats source bytes, comments, Unicode,
//! or CRLF line endings.

pub mod coord_calc;
pub mod ctm;
pub mod layouts;
pub mod lexer;
pub mod model;
pub mod packages;
pub mod parser;
pub mod patch_planner;
pub mod path_graph;
pub mod pgfkeys;
pub mod pgfmath;
pub mod relational_geom;
pub mod tikzmath;

pub use coord_calc::{CoordEvalContext, ResolvedCoord, eval_path_let_bindings, resolve_tikz_coord};
pub use ctm::{
    Affine2D, Basis3D, CtmDelta, CtmState, detect_transform_canvas_warnings,
    invert_world_delta_to_local, parse_scope_ctm_delta, parse_tex_length_cm,
};
pub use layouts::{
    ChainNodeSpec, ChainSpec, GraphEdgeSpec, GraphSpec, MAX_TREE_DEPTH, MatrixCellSpec, MatrixSpec,
    TreeNodeSpec, detect_graphdrawing_lualatex_requirement,
    detect_matrix_beamer_ampersand_conflict, inspect_chains, parse_graph_spec, parse_matrix_spec,
    parse_tikz_tree, plan_patch_matrix_cell,
};
pub use model::*;
pub use packages::{
    ChemfigCall, ChemfigTag, ChemistrySummary, CircuitikzBipole, CircuitikzMultipole,
    CircuitikzSummary, DimlineSpec, DimlineSummary, ForestNode, ForestSummary, ForestTree,
    MAX_FOREST_DEPTH, MAX_SCAN_ITEMS, ModiagramCommand, OpticsElement, OpticsSummary,
    PgfplotsAxisBlock, PgfplotsSummary, QuantikzBlock, QuantikzDirective, QuantikzSummary,
    ScientificPackageSummary, StanliCommand, StanliSummary, TdplotCamera, TdplotSummary,
    TikzCdArrow, TikzCdBlock, TikzCdSummary, TkzEuclideCommand, TkzEuclideSummary,
    circuitikz_pin_anchors, map_axis_cs_to_sheet_cm, map_rel_axis_cs_to_sheet_cm,
    project_tdplot_3d, scan_scientific_package_constructs,
};
pub use parser::{find_statement_by_id, parse_tikz_cst};
pub use patch_planner::{
    CstPatchEdit, CstPatchPlan, classify_token_editability, plan_clean_legacy_n1, plan_span_replace,
};
pub use path_graph::{
    InlineDecorationKind, InlinePathDecoration, PathActionGraph, PathActionKind, PathSegment,
    PathSegmentKind, parse_path_action_graph, plan_patch_path_segment_coord,
};
pub use pgfkeys::{
    EVERY_HOOKS, PgfKeyEntry, PgfKeyHandler, PgfLayerBlock, PgfLayersAndClips, PropertyProvenance,
    ResolvedProperty, ScopedClip, StyleDefinition, TikzStyleCascade, detect_pgflayers_and_clips,
    parse_pgfkeys_ast, patch_pgf_key_in_bracket,
};
pub use pgfmath::{
    MAX_EXPR_DEPTH, PT_PER_CM, PT_PER_IN, PgfMathEnv, UserMathFn, eval_pgfmath,
    parse_macro_defs_from_source,
};
pub use relational_geom::{
    CleanNodeSpec, Curve2D, MAX_INTERSECTION_HITS, MultipartPart, NodeLabelOrPin, PositioningSpec,
    circle_through_radius, compute_fit_bounds, detect_quotes_babel_warning, intersect_curves,
    parse_clean_node_spec, resolve_positioned_center,
};
pub use tikzmath::{
    MAX_FOR_STEPS, TikzMathBinding, TikzMathProgram, TikzMathVarKind, inspect_and_eval_tikzmath,
};

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tikz_cst::lexer::{
        detect_class_c_token, detect_legacy_n1_span, extract_node_name_and_at,
        has_inline_node_in_path, is_escaped, scan_balanced_braces, scan_balanced_brackets,
        scan_statement_until_semicolon,
    };

    fn apply_edits(source: &str, plan: &CstPatchPlan) -> String {
        assert!(plan.ok, "patch plan refused: {:?}", plan.refusal_ru);
        let mut out = source.to_owned();
        let mut edits = plan.edits.clone();
        edits.sort_by_key(|a| std::cmp::Reverse(a.start_byte));
        for edit in edits {
            assert_eq!(&out[edit.start_byte..edit.end_byte], edit.expected_old);
            out.replace_range(edit.start_byte..edit.end_byte, &edit.replacement);
        }
        out
    }

    #[test]
    fn parses_multiline_draw_with_inline_node_and_preserves_utf8() {
        let src = "\\documentclass{standalone}\n\
\\usepackage{tikz}\n\
\\usetikzlibrary{calc,positioning}\n\
\\definecolor{accent}{RGB}{10,80,160}\n\
\\colorlet{softaccent}{accent!40}\n\
\\pgfmathsetmacro{\\R}{2.4}\n\
\\pgfdeclarelayer{background}\n\
\\pgfsetlayers{background,main}\n\
\\begin{document}\n\
\\begin{tikzpicture}[scale=1.2]\n\
  \\draw[thick, color=accent]\n\
    (0,0) -- (1,1)\n\
    node[above] {$f(x)$ Привет 🚀};\n\
  \\node[draw] (lbl) at (2, 0.5) {Точка 🎯};\n\
\\end{tikzpicture}\n\
\\end{document}\n";

        let doc = parse_tikz_cst(src, 7).expect("parse ok");
        assert_eq!(doc.revision, 7);
        assert_eq!(doc.line_ending, "lf");
        assert_eq!(doc.byte_len, src.len());
        assert_eq!(doc.opaque_count, 0);
        assert_eq!(doc.refused_count, 0);
        assert_eq!(doc.pictures.len(), 1);
        assert!(
            doc.preamble
                .iter()
                .any(|p| p.kind == PreambleItemKind::DocumentClass)
        );
        assert!(
            doc.preamble
                .iter()
                .any(|p| p.kind == PreambleItemKind::UseTikzLibrary)
        );
        assert!(doc.preamble.iter().any(
            |p| p.kind == PreambleItemKind::DefineColor && p.name.as_deref() == Some("accent")
        ));
        assert!(
            doc.preamble
                .iter()
                .any(|p| p.kind == PreambleItemKind::ColorLet)
        );
        assert!(doc.preamble.iter().any(
            |p| p.kind == PreambleItemKind::PgfMathSetMacro && p.name.as_deref() == Some("\\R")
        ));
        assert!(
            doc.preamble
                .iter()
                .any(|p| p.kind == PreambleItemKind::PgfDeclareLayer
                    && p.name.as_deref() == Some("background"))
        );
        assert!(
            doc.preamble
                .iter()
                .any(|p| p.kind == PreambleItemKind::PgfSetLayers)
        );

        let pic = &doc.pictures[0];
        assert_eq!(
            pic.options_span.as_ref().and_then(|s| s.slice(src)),
            Some("[scale=1.2]")
        );
        assert_eq!(pic.statements.len(), 2);

        let draw = &pic.statements[0];
        assert_eq!(draw.decidability, DecidabilityClass::ClassA);
        match &draw.kind {
            TikzStatementKind::PathStatement {
                action,
                options_span,
                is_multiline,
                has_inline_node,
                legacy_n1_span,
                ..
            } => {
                assert_eq!(*action, TikzPathAction::Draw);
                assert_eq!(
                    options_span.as_ref().and_then(|s| s.slice(src)),
                    Some("[thick, color=accent]")
                );
                assert!(*is_multiline);
                assert!(*has_inline_node);
                assert!(legacy_n1_span.is_none());
            }
            other => panic!("expected PathStatement, got {other:?}"),
        }
        assert!(
            draw.span
                .slice(src)
                .expect("valid utf8")
                .contains("Привет 🚀")
        );
        assert_eq!(draw.span.line_start, 11);
        assert_eq!(draw.span.line_end, 13);

        let node = &pic.statements[1];
        match &node.kind {
            TikzStatementKind::NodeStatement {
                command,
                name,
                options_span,
                at_span,
                content_span,
                ..
            } => {
                assert_eq!(command, "\\node");
                assert_eq!(name.as_deref(), Some("lbl"));
                assert_eq!(
                    options_span.as_ref().and_then(|s| s.slice(src)),
                    Some("[draw]")
                );
                assert_eq!(
                    at_span.as_ref().and_then(|s| s.slice(src)),
                    Some("(2, 0.5)")
                );
                assert_eq!(
                    content_span.as_ref().and_then(|s| s.slice(src)),
                    Some("{Точка 🎯}")
                );
            }
            other => panic!("expected NodeStatement, got {other:?}"),
        }
    }

    #[test]
    fn parses_scopes_layers_foreach_tikzmath_axis_and_finds_by_id() {
        let src = "\\begin{tikzpicture}\n\
\\begin{pgfonlayer}{background}\n\
  \\fill[gray!10] (0,0) rectangle (4,4);\n\
\\end{pgfonlayer}\n\
\\begin{scope}[shift={(1,2)}]\n\
  \\foreach [count=\\i] \\x in {1,2,3} {\n\
    \\draw (\\x,0) -- (\\x,\\i);\n\
  }\n\
  \\tikzmath{\n\
    real \\a;\n\
    \\a = 1.5;\n\
  }\n\
\\end{scope}\n\
\\begin{axis}[xlabel=$x$, ylabel=$y$]\n\
  \\addplot {x^2};\n\
\\end{axis}\n\
\\pgfmathsetmacro{\\k}{3}\n\
\\end{tikzpicture}\n";

        let doc = parse_tikz_cst(src, 1).expect("parse ok");
        assert_eq!(doc.opaque_count, 0);
        assert_eq!(doc.refused_count, 0);
        let stmts = &doc.pictures[0].statements;
        assert_eq!(stmts.len(), 4);

        let fill_id = match &stmts[0].kind {
            TikzStatementKind::LayerBlock { layer_name, body } => {
                assert_eq!(layer_name, "background");
                assert_eq!(body.len(), 1);
                body[0].id
            }
            other => panic!("expected LayerBlock, got {other:?}"),
        };
        assert_eq!(
            find_statement_by_id(&doc, fill_id).map(|s| s.raw_command.as_str()),
            Some("\\fill")
        );

        let foreach_id = match &stmts[1].kind {
            TikzStatementKind::ScopeBlock { options_span, body } => {
                assert_eq!(
                    options_span.as_ref().and_then(|s| s.slice(src)),
                    Some("[shift={(1,2)}]")
                );
                assert_eq!(body.len(), 2);
                assert!(matches!(
                    &body[0].kind,
                    TikzStatementKind::ForeachBlock {
                        options_span: Some(_),
                        ..
                    }
                ));
                assert!(matches!(
                    &body[1].kind,
                    TikzStatementKind::TikzMathBlock { .. }
                ));
                body[0].id
            }
            other => panic!("expected ScopeBlock, got {other:?}"),
        };
        assert!(find_statement_by_id(&doc, foreach_id).is_some());
        assert!(find_statement_by_id(&doc, 999_999).is_none());

        match &stmts[2].kind {
            TikzStatementKind::AxisBlock {
                env_name,
                options_span,
                body_span,
            } => {
                assert_eq!(env_name, "axis");
                assert_eq!(
                    options_span.as_ref().and_then(|s| s.slice(src)),
                    Some("[xlabel=$x$, ylabel=$y$]")
                );
                assert!(body_span.slice(src).expect("slice").contains("\\addplot"));
            }
            other => panic!("expected AxisBlock, got {other:?}"),
        }

        assert!(matches!(
            &stmts[3].kind,
            TikzStatementKind::PackageStatement { package, .. } if package == "pgfmath"
        ));
    }

    #[test]
    fn isolates_class_b_and_class_c_without_rejecting_document() {
        let src = "\\begin{tikzpicture}\n\
\\newcommand{\\helper}[1]{#1}\n\
\\input{shared.tex}\n\
\\ifnum 1=1 \\draw (0,0)--(1,1); \\fi\n\
\\def\\foo{bar}\n\
\\draw (0,0) -- (2,0);\n\
\\catcode`\\@=11\n\
\\csname foo\\endcsname\n\
\\write18{echo nope}\n\
\\node[above] (safe) at (1,0) {OK};\n\
\\end{tikzpicture}\n";

        let doc = parse_tikz_cst(src, 3).expect("must not fail");
        assert_eq!(doc.opaque_count, 4);
        assert_eq!(doc.refused_count, 3);
        let stmts = &doc.pictures[0].statements;
        assert_eq!(stmts.len(), 9);
        assert_eq!(stmts[0].decidability, DecidabilityClass::ClassB);
        assert_eq!(stmts[1].decidability, DecidabilityClass::ClassB);
        assert_eq!(stmts[2].decidability, DecidabilityClass::ClassB);
        assert_eq!(stmts[3].decidability, DecidabilityClass::ClassB);
        assert_eq!(stmts[4].decidability, DecidabilityClass::ClassA);
        assert_eq!(stmts[5].decidability, DecidabilityClass::ClassC);
        assert_eq!(stmts[6].decidability, DecidabilityClass::ClassC);
        assert_eq!(stmts[7].decidability, DecidabilityClass::ClassC);
        assert_eq!(stmts[8].decidability, DecidabilityClass::ClassA);
        assert!(matches!(
            &stmts[5].kind,
            TikzStatementKind::RefusedControlNode { token, .. } if token == "\\catcode"
        ));
        assert!(matches!(
            &stmts[6].kind,
            TikzStatementKind::RefusedControlNode { token, .. } if token == "\\csname"
        ));
        assert!(matches!(
            &stmts[7].kind,
            TikzStatementKind::RefusedControlNode { token, .. } if token == "\\write18"
        ));
    }

    #[test]
    fn preserves_crlf_and_cleans_legacy_n1_without_touching_comments_or_verbatim() {
        let src = "\\begin{tikzpicture}\r\n\
\\draw (0,0) -- (1,1); % tikzarium:n1:7b22736368656d61223a312c226964223a312c22746f6f6c223a226c696e65222c226472616674223a7b2276616c756573223a7b7d7d7d\r\n\
\\node (A) at (0,0) {100\\%}; % tikzarium:n1:7b22736368656d61223a312c226964223a322c22746f6f6c223a226e6f6465222c226472616674223a7b2276616c756573223a7b7d7d7d\r\n\
\\draw (0,1) -- (1,0); % user comment\r\n\
\\draw (1,0) -- (2,0); % tikzarium:n1:fake\r\n\
\\begin{verbatim}\r\n\
\\draw (0,0) -- (1,1); % tikzarium:n1:deadbeef\r\n\
\\end{verbatim}\r\n\
\\node {\\verb|% tikzarium:n1:deadbeef|};\r\n\
\\end{tikzpicture}\r\n";

        let doc = parse_tikz_cst(src, 2).expect("parse ok");
        assert_eq!(doc.line_ending, "crlf");
        assert_eq!(doc.legacy_n1_count, 2);

        let plan = plan_clean_legacy_n1(src, 2);
        assert!(plan.ok);
        assert_eq!(plan.edits.len(), 2);
        assert_eq!(
            plan.edits[0].expected_old,
            " % tikzarium:n1:7b22736368656d61223a312c226964223a312c22746f6f6c223a226c696e65222c226472616674223a7b2276616c756573223a7b7d7d7d"
        );
        assert_eq!(
            plan.edits[1].expected_old,
            " % tikzarium:n1:7b22736368656d61223a312c226964223a322c22746f6f6c223a226e6f6465222c226472616674223a7b2276616c756573223a7b7d7d7d"
        );

        let cleaned = apply_edits(src, &plan);
        assert!(cleaned.contains("\\draw (0,0) -- (1,1);\r\n"));
        assert!(cleaned.contains("\\node (A) at (0,0) {100\\%};\r\n"));
        assert!(cleaned.contains("% user comment\r\n"));
        assert!(cleaned.contains("% tikzarium:n1:fake\r\n"));
        assert!(cleaned.contains("\\begin{verbatim}\r\n\\draw (0,0) -- (1,1); % tikzarium:n1:deadbeef\r\n\\end{verbatim}\r\n"));
        assert!(cleaned.contains("\\verb|% tikzarium:n1:deadbeef|"));
    }

    #[test]
    fn escaped_percent_and_double_backslash_comment_parity_and_verb() {
        assert!(is_escaped(b"\\%", 1));
        assert!(!is_escaped(b"\\\\%", 2));
        assert!(is_escaped(b"\\\\\\%", 3));

        let with_verb = b"\\node {\\verb|\\catcode|}; \\draw (0,0)--(1,1);";
        assert_eq!(detect_class_c_token(with_verb, 0, with_verb.len()), None);

        let with_escaped_slash_before_cmd = b"\\\\catcode";
        assert_eq!(
            detect_class_c_token(
                with_escaped_slash_before_cmd,
                0,
                with_escaped_slash_before_cmd.len()
            ),
            None
        );

        let with_colorlet = b"\\colorlet{myred}{red!50}";
        assert_eq!(
            detect_class_c_token(with_colorlet, 0, with_colorlet.len()),
            None
        );

        let with_comment_percent = b"\\draw (0,0)--(1,1); % \\write18{ls}";
        assert_eq!(
            detect_class_c_token(with_comment_percent, 0, with_comment_percent.len()),
            None
        );

        let with_double_slash_comment = b"\\\\% tikzarium:n1:deadbeef";
        assert!(
            detect_legacy_n1_span(
                with_double_slash_comment,
                0,
                with_double_slash_comment.len()
            )
            .is_none()
        );

        let path_with_escaped_pct_and_semicolon = b"\\draw (0,0) -- (1,1) node {100\\% ; ok};";
        assert_eq!(
            scan_statement_until_semicolon(path_with_escaped_pct_and_semicolon, 0),
            Some(path_with_escaped_pct_and_semicolon.len())
        );

        let opts = b"[label={[red]above:x}]";
        assert_eq!(scan_balanced_brackets(opts, 0), Some(opts.len()));
        assert_eq!(scan_balanced_braces(b"{a\\{b\\}c}", 0), Some(9));
        assert!(has_inline_node_in_path(
            b"(0,0)--node[midway]{$f$}(1,1)",
            0,
            29
        ));
        assert!(!has_inline_node_in_path(b"(0,0)--(1,1) % node", 0, 19));
        assert!(!has_inline_node_in_path(b"(0,0)--{node}(1,1)", 0, 18));

        let node_bytes = b"[red] (P1) at ($(A)!0.5!(B)$) {X}";
        let parts = extract_node_name_and_at(node_bytes, 0, node_bytes.len());
        assert_eq!(parts.name.as_deref(), Some("P1"));
        assert_eq!(parts.options, Some((0, 5)));
        assert_eq!(parts.at_coord, Some((14, 29)));
        assert_eq!(parts.content, Some((30, 33)));
    }

    #[test]
    fn plan_span_replace_validates_sha_utf8_crlf_and_class_c() {
        let src = "Привет\r\n\\draw (0,0)--(1,1);\r\n";
        let sha = model::sha256_hex(src.as_bytes());

        // Valid replacement.
        let start = src.find("(1,1)").expect("present");
        let ok_plan = plan_span_replace(src, 4, &sha, start, start + 5, "(2,3)", "Сдвиг точки");
        assert!(ok_plan.ok);
        assert_eq!(
            apply_edits(src, &ok_plan),
            "Привет\r\n\\draw (0,0)--(2,3);\r\n"
        );

        // Stale SHA.
        let stale = plan_span_replace(src, 4, "0000", start, start + 5, "(2,3)", "x");
        assert!(!stale.ok);
        assert!(stale.refusal_ru.is_some());

        // Mid-UTF-8 byte (inside Cyrillic 'П').
        let mid_utf8 = plan_span_replace(src, 4, &sha, 1, 2, "x", "x");
        assert!(!mid_utf8.ok);

        // Splitting CRLF between '\r' and '\n'.
        let cr_pos = src.find('\r').expect("cr");
        let split_crlf = plan_span_replace(src, 4, &sha, cr_pos + 1, cr_pos + 1, "x", "x");
        assert!(!split_crlf.ok);

        // Refuses introducing Class C token.
        let inject_c = plan_span_replace(src, 4, &sha, start, start + 5, "\\write18{id}", "x");
        assert!(!inject_c.ok);
    }

    #[test]
    fn classifies_token_editability_modes() {
        assert_eq!(
            classify_token_editability("2.40cm"),
            EditabilityMode::FreeLiteral
        );
        assert_eq!(
            classify_token_editability("(-1.5, 2.0)"),
            EditabilityMode::FreeLiteral
        );
        assert_eq!(
            classify_token_editability("1.5e-3"),
            EditabilityMode::FreeLiteral
        );
        assert_eq!(
            classify_token_editability("\\R"),
            EditabilityMode::ParametricVar
        );
        assert_eq!(
            classify_token_editability("2*\\R"),
            EditabilityMode::ParametricVar
        );
        assert_eq!(
            classify_token_editability("right=1.2cm of A"),
            EditabilityMode::RelationalOffset
        );
        assert_eq!(
            classify_token_editability("($(A)!0.35!(B)$)"),
            EditabilityMode::RelationalOffset
        );
        assert_eq!(
            classify_token_editability("(30:2cm)"),
            EditabilityMode::RelationalOffset
        );
        assert_eq!(
            classify_token_editability("(I-1)"),
            EditabilityMode::DerivedZeroDof
        );
        assert_eq!(
            classify_token_editability("(A |- B)"),
            EditabilityMode::DerivedZeroDof
        );
        assert_eq!(
            classify_token_editability("(A -| B)"),
            EditabilityMode::DerivedZeroDof
        );
    }

    #[test]
    fn enforces_max_group_depth_and_source_size_limits() {
        let deep = format!(
            "\\begin{{tikzpicture}}\n\\tikzmath{{{}}};\n\\end{{tikzpicture}}\n",
            "{".repeat(MAX_GROUP_DEPTH + 4) + &"}".repeat(MAX_GROUP_DEPTH + 4)
        );
        assert!(matches!(
            parse_tikz_cst(&deep, 1),
            Err(CstError::InvalidGroupDepth { .. })
        ));

        let deep_stmt = format!(
            "{}{};",
            "{".repeat(MAX_GROUP_DEPTH + 4),
            "}".repeat(MAX_GROUP_DEPTH + 4)
        );
        assert_eq!(
            scan_statement_until_semicolon(deep_stmt.as_bytes(), 0),
            None
        );

        let oversized = " ".repeat(MAX_CST_SOURCE_BYTES + 1);
        assert!(matches!(
            parse_tikz_cst(&oversized, 1),
            Err(CstError::SourceTooLarge { .. })
        ));
    }
}
