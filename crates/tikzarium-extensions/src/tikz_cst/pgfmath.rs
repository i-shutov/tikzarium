//! Bounded recursive-descent `pgfmath` evaluator and preamble macro extractor.
//!
//! Supports arithmetic, comparisons, logicals, ternary/conditional short-circuiting,
//! degree-mode trigonometry with radian suffix `r`, array indexing, TeX length units
//! normalized to `cm`, user-defined functions, macro cycle detection, and depth limiting.

use std::collections::BTreeMap;
use std::f64::consts::{E, PI};

use serde::{Deserialize, Serialize};

use crate::tikz_cst::lexer::{
    is_escaped, read_control_seq, scan_balanced_braces, skip_comment_line, skip_verb,
    skip_verbatim_env, skip_ws_and_comments,
};
use crate::tikz_cst::pgfkeys::strip_outer_braces;

/// Maximum recursion depth allowed when evaluating `pgfmath` expressions.
pub const MAX_EXPR_DEPTH: usize = 32;

/// Number of TeX points (`pt`) per centimeter (`72.27 / 2.54 ≈ 28.4527559`).
pub const PT_PER_CM: f64 = 72.27 / 2.54;

/// Number of TeX points (`pt`) per inch.
pub const PT_PER_IN: f64 = 72.27;

const CM_PER_PT: f64 = 2.54 / PT_PER_IN;
const CM_PER_BP: f64 = 2.54 / 72.0;
const CM_PER_MM: f64 = 0.1;
const CM_PER_IN: f64 = 2.54;
const TRIG_ZERO_EPS: f64 = 1e-12;

/// User-defined `pgfmath` or `\tikzmath` function entry.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct UserMathFn {
    pub name: String,
    pub params: Vec<String>,
    pub body_expr: String,
}

/// Evaluation environment for `pgfmath` expressions and `\tikzmath` blocks.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct PgfMathEnv {
    pub vars: BTreeMap<String, f64>,
    pub arrays: BTreeMap<String, Vec<f64>>,
    pub functions: BTreeMap<String, UserMathFn>,
    /// Unresolved macro expressions retained for lazy expansion and cycle detection.
    pub raw_macros: BTreeMap<String, String>,
}

impl PgfMathEnv {
    /// Construct an empty environment.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Extract `\pgfmathsetmacro`, `\pgfmathtruncatemacro`, `\pgfmathdeclarefunction`, and
    /// numeric `\def\var{expr}` definitions from a TeX/TikZ source string.
    #[must_use]
    pub fn parse_macro_defs_from_source(source: &str) -> Self {
        parse_macro_defs_from_source(source)
    }

    fn lookup_var(&self, name: &str) -> Option<f64> {
        if let Some(&val) = self.vars.get(name) {
            return Some(val);
        }
        if let Some(stripped) = name.strip_prefix('\\') {
            self.vars.get(stripped).copied()
        } else {
            self.vars.get(&format!("\\{name}")).copied()
        }
    }

    fn lookup_raw_macro(&self, name: &str) -> Option<(&str, &str)> {
        if let Some((k, v)) = self.raw_macros.get_key_value(name) {
            return Some((k.as_str(), v.as_str()));
        }
        if let Some(stripped) = name.strip_prefix('\\') {
            self.raw_macros
                .get_key_value(stripped)
                .map(|(k, v)| (k.as_str(), v.as_str()))
        } else {
            let with_slash = format!("\\{name}");
            self.raw_macros
                .get_key_value(&with_slash)
                .map(|(k, v)| (k.as_str(), v.as_str()))
        }
    }

    fn lookup_array(&self, name: &str) -> Option<&[f64]> {
        if let Some(arr) = self.arrays.get(name) {
            return Some(arr.as_slice());
        }
        if let Some(stripped) = name.strip_prefix('\\') {
            self.arrays.get(stripped).map(Vec::as_slice)
        } else {
            self.arrays.get(&format!("\\{name}")).map(Vec::as_slice)
        }
    }

    fn lookup_fn(&self, name: &str) -> Option<&UserMathFn> {
        if let Some(f) = self.functions.get(name) {
            return Some(f);
        }
        if let Some(stripped) = name.strip_prefix('\\') {
            self.functions.get(stripped)
        } else {
            self.functions.get(&format!("\\{name}"))
        }
    }
}

/// Evaluate a `pgfmath` expression against `env`.
///
/// Returns `Err` on syntax errors, division by zero, domain errors, non-finite results,
/// recursion depth above [`MAX_EXPR_DEPTH`], or cyclic macro/function references.
pub fn eval_pgfmath(expr: &str, env: &PgfMathEnv) -> Result<f64, String> {
    let mut visiting = Vec::new();
    eval_pgfmath_inner(expr, env, &mut visiting, 0)
}

fn eval_pgfmath_inner(
    expr: &str,
    env: &PgfMathEnv,
    visiting: &mut Vec<String>,
    depth: usize,
) -> Result<f64, String> {
    if depth > MAX_EXPR_DEPTH {
        return Err(format!(
            "Превышена максимальная глубина выражения pgfmath ({MAX_EXPR_DEPTH})"
        ));
    }
    let trimmed = expr.trim();
    if trimmed.is_empty() {
        return Err("Пустое выражение pgfmath".to_owned());
    }
    let mut parser = Parser {
        bytes: trimmed.as_bytes(),
        pos: 0,
        env,
        visiting,
        depth,
        active: true,
    };
    let val = parser.parse_expr_with_rad_suffix()?;
    parser.skip_ws();
    if parser.pos < parser.bytes.len() {
        let rest = &trimmed[parser.pos..];
        return Err(format!("Неожиданный хвост выражения pgfmath: '{rest}'"));
    }
    ensure_finite(val, trimmed)
}

fn ensure_finite(val: f64, ctx: &str) -> Result<f64, String> {
    if val.is_finite() {
        Ok(val)
    } else {
        Err(format!("Неконечный результат вычисления '{ctx}'"))
    }
}

/// Return `true` if `expr` ends with an explicit TeX length unit suffix (`cm`, `mm`, `pt`, `bp`, `in`).
pub(crate) fn has_explicit_tex_length_unit(expr: &str) -> bool {
    let bytes = expr.trim().as_bytes();
    if bytes.len() < 2 {
        return false;
    }
    // Check whether any top-level length unit token appears (e.g. `1cm`, `1cm + 2mm`, `2*\R pt`).
    let mut i = 0usize;
    while i + 1 < bytes.len() {
        let pair = [
            bytes[i].to_ascii_lowercase(),
            bytes[i + 1].to_ascii_lowercase(),
        ];
        let is_unit = matches!(&pair, b"cm" | b"mm" | b"pt" | b"bp" | b"in");
        if is_unit {
            let after_ok = bytes
                .get(i + 2)
                .is_none_or(|b| !b.is_ascii_alphanumeric() && *b != b'_');
            // Distinguish length units after a numeric/closing token or whitespace from words.
            let preceded_by_val = i > 0
                && (bytes[i - 1].is_ascii_digit()
                    || matches!(bytes[i - 1], b'.' | b')' | b']' | b' ' | b'\t'));
            if after_ok && preceded_by_val {
                return true;
            }
        }
        i += 1;
    }
    false
}

/// Parse a `cm`/`mm`/`pt`/`bp`/`in` suffix factor at the start of `slice`.
fn match_unit_prefix(slice: &[u8]) -> Option<(f64, usize)> {
    if slice.len() < 2 {
        return None;
    }
    let after_ok = slice
        .get(2)
        .is_none_or(|b| !b.is_ascii_alphanumeric() && *b != b'_');
    if !after_ok {
        return None;
    }
    let pair = [slice[0].to_ascii_lowercase(), slice[1].to_ascii_lowercase()];
    let factor = match &pair {
        b"cm" => 1.0,
        b"mm" => CM_PER_MM,
        b"pt" => CM_PER_PT,
        b"bp" => CM_PER_BP,
        b"in" => CM_PER_IN,
        _ => return None,
    };
    Some((factor, 2))
}

struct Parser<'a> {
    bytes: &'a [u8],
    pos: usize,
    env: &'a PgfMathEnv,
    visiting: &'a mut Vec<String>,
    depth: usize,
    active: bool,
}

impl<'a> Parser<'a> {
    fn skip_ws(&mut self) {
        self.pos = skip_ws_and_comments(self.bytes, self.pos);
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn peek_two(&self) -> Option<[u8; 2]> {
        if self.pos + 1 < self.bytes.len() {
            Some([self.bytes[self.pos], self.bytes[self.pos + 1]])
        } else {
            None
        }
    }

    fn enter_nested(&mut self) -> Result<(), String> {
        self.depth += 1;
        if self.depth > MAX_EXPR_DEPTH {
            return Err(format!(
                "Превышена максимальная глубина выражения pgfmath ({MAX_EXPR_DEPTH})"
            ));
        }
        Ok(())
    }

    fn exit_nested(&mut self) {
        self.depth = self.depth.saturating_sub(1);
    }

    fn parse_expr_with_rad_suffix(&mut self) -> Result<f64, String> {
        let mut val = self.parse_ternary()?;
        self.skip_ws();
        // Standalone postfix `r` converts the preceding expression from radians to degrees.
        if self.peek() == Some(b'r') {
            let next_ok = self
                .bytes
                .get(self.pos + 1)
                .is_none_or(|b| !b.is_ascii_alphanumeric() && *b != b'_');
            if next_ok {
                self.pos += 1;
                if self.active {
                    val = val.to_degrees();
                    val = ensure_finite(val, "radian suffix r")?;
                }
            }
        }
        Ok(val)
    }

    fn parse_ternary(&mut self) -> Result<f64, String> {
        let cond = self.parse_or()?;
        self.skip_ws();
        if self.peek() == Some(b'?') {
            self.pos += 1;
            self.enter_nested()?;
            let prev_active = self.active;
            let cond_true = prev_active && cond != 0.0;

            self.active = cond_true;
            let then_val = self.parse_ternary();
            self.active = prev_active;
            let then_val = then_val?;

            self.skip_ws();
            if self.peek() != Some(b':') {
                self.exit_nested();
                return Err("Ожидалось ':' в тернарном выражении".to_owned());
            }
            self.pos += 1;

            self.active = prev_active && !cond_true;
            let else_val = self.parse_ternary();
            self.active = prev_active;
            self.exit_nested();
            let else_val = else_val?;

            return Ok(if cond_true { then_val } else { else_val });
        }
        Ok(cond)
    }

    fn parse_or(&mut self) -> Result<f64, String> {
        let mut lhs = self.parse_and()?;
        loop {
            self.skip_ws();
            if self.peek_two() == Some(*b"||") {
                self.pos += 2;
                let prev_active = self.active;
                let lhs_true = lhs != 0.0;
                self.active = prev_active && !lhs_true;
                let rhs = self.parse_and();
                self.active = prev_active;
                let rhs = rhs?;
                if prev_active {
                    lhs = if lhs_true || rhs != 0.0 { 1.0 } else { 0.0 };
                }
            } else {
                break;
            }
        }
        Ok(lhs)
    }

    fn parse_and(&mut self) -> Result<f64, String> {
        let mut lhs = self.parse_comparison()?;
        loop {
            self.skip_ws();
            if self.peek_two() == Some(*b"&&") {
                self.pos += 2;
                let prev_active = self.active;
                let lhs_true = lhs != 0.0;
                self.active = prev_active && lhs_true;
                let rhs = self.parse_comparison();
                self.active = prev_active;
                let rhs = rhs?;
                if prev_active {
                    lhs = if lhs_true && rhs != 0.0 { 1.0 } else { 0.0 };
                }
            } else {
                break;
            }
        }
        Ok(lhs)
    }

    fn parse_comparison(&mut self) -> Result<f64, String> {
        let mut lhs = self.parse_add()?;
        loop {
            self.skip_ws();
            let op = match self.peek_two() {
                Some([b'<', b'=']) => {
                    self.pos += 2;
                    "<="
                }
                Some([b'>', b'=']) => {
                    self.pos += 2;
                    ">="
                }
                Some([b'=', b'=']) => {
                    self.pos += 2;
                    "=="
                }
                Some([b'!', b'=']) => {
                    self.pos += 2;
                    "!="
                }
                _ => match self.peek() {
                    Some(b'<') => {
                        self.pos += 1;
                        "<"
                    }
                    Some(b'>') => {
                        self.pos += 1;
                        ">"
                    }
                    _ => break,
                },
            };
            let rhs = self.parse_add()?;
            if self.active {
                let res = match op {
                    "<" => lhs < rhs,
                    "<=" => lhs <= rhs,
                    ">" => lhs > rhs,
                    ">=" => lhs >= rhs,
                    "==" => (lhs - rhs).abs() <= 1e-12,
                    "!=" => (lhs - rhs).abs() > 1e-12,
                    _ => false,
                };
                lhs = if res { 1.0 } else { 0.0 };
            }
        }
        Ok(lhs)
    }

    fn parse_add(&mut self) -> Result<f64, String> {
        let mut lhs = self.parse_mul()?;
        loop {
            self.skip_ws();
            match self.peek() {
                Some(b'+') => {
                    self.pos += 1;
                    let rhs = self.parse_mul()?;
                    if self.active {
                        lhs = ensure_finite(lhs + rhs, "+")?;
                    }
                }
                Some(b'-') => {
                    self.pos += 1;
                    let rhs = self.parse_mul()?;
                    if self.active {
                        lhs = ensure_finite(lhs - rhs, "-")?;
                    }
                }
                _ => break,
            }
        }
        Ok(lhs)
    }

    fn parse_mul(&mut self) -> Result<f64, String> {
        let mut lhs = self.parse_unary()?;
        loop {
            self.skip_ws();
            match self.peek() {
                Some(b'*') => {
                    self.pos += 1;
                    let rhs = self.parse_unary()?;
                    if self.active {
                        lhs = ensure_finite(lhs * rhs, "*")?;
                    }
                }
                Some(b'/') => {
                    self.pos += 1;
                    let rhs = self.parse_unary()?;
                    if self.active {
                        if rhs == 0.0 {
                            return Err("Деление на ноль в выражении pgfmath".to_owned());
                        }
                        lhs = ensure_finite(lhs / rhs, "/")?;
                    }
                }
                _ => break,
            }
        }
        Ok(lhs)
    }

    fn parse_unary(&mut self) -> Result<f64, String> {
        self.skip_ws();
        match self.peek() {
            Some(b'+') => {
                self.pos += 1;
                self.enter_nested()?;
                let val = self.parse_unary();
                self.exit_nested();
                val
            }
            Some(b'-') => {
                self.pos += 1;
                self.enter_nested()?;
                let val = self.parse_unary();
                self.exit_nested();
                let val = val?;
                Ok(if self.active { -val } else { 0.0 })
            }
            Some(b'!') => {
                self.pos += 1;
                self.enter_nested()?;
                let val = self.parse_unary();
                self.exit_nested();
                let val = val?;
                Ok(if self.active {
                    if val == 0.0 { 1.0 } else { 0.0 }
                } else {
                    0.0
                })
            }
            _ => self.parse_power(),
        }
    }

    fn parse_power(&mut self) -> Result<f64, String> {
        let base = self.parse_postfix()?;
        self.skip_ws();
        if self.peek() == Some(b'^') {
            self.pos += 1;
            self.enter_nested()?;
            let exp = self.parse_unary();
            self.exit_nested();
            let exp = exp?;
            if self.active {
                let res = base.powf(exp);
                return ensure_finite(res, "^");
            }
        }
        Ok(base)
    }

    fn parse_postfix(&mut self) -> Result<f64, String> {
        let mut val = self.parse_primary()?;
        self.skip_ws();
        if let Some((factor, len)) = match_unit_prefix(&self.bytes[self.pos..]) {
            self.pos += len;
            if self.active {
                val = ensure_finite(val * factor, "unit")?;
            }
        }
        Ok(val)
    }

    fn parse_primary(&mut self) -> Result<f64, String> {
        self.skip_ws();
        let Some(b) = self.peek() else {
            return Err("Неожиданный конец выражения pgfmath".to_owned());
        };

        if b == b'(' {
            self.pos += 1;
            self.enter_nested()?;
            let val = self.parse_expr_with_rad_suffix();
            self.exit_nested();
            let val = val?;
            self.skip_ws();
            if self.peek() != Some(b')') {
                return Err("Незакрытая круглая скобка в выражении pgfmath".to_owned());
            }
            self.pos += 1;
            return Ok(val);
        }

        if b == b'{' {
            return self.parse_array_literal_index();
        }

        if b.is_ascii_digit() || b == b'.' {
            return self.parse_number();
        }

        if b == b'\\' {
            return self.parse_macro_primary();
        }

        if b == b'#' {
            return self.parse_param_primary();
        }

        if b.is_ascii_alphabetic() || b == b'_' {
            return self.parse_ident_or_call();
        }

        Err(format!(
            "Неожиданный символ '{}' в выражении pgfmath",
            b as char
        ))
    }

    fn parse_number(&mut self) -> Result<f64, String> {
        let start = self.pos;
        let mut seen_digit = false;
        while let Some(b) = self.peek() {
            if b.is_ascii_digit() {
                seen_digit = true;
                self.pos += 1;
            } else {
                break;
            }
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            while let Some(b) = self.peek() {
                if b.is_ascii_digit() {
                    seen_digit = true;
                    self.pos += 1;
                } else {
                    break;
                }
            }
        }
        if !seen_digit {
            return Err("Ожидалось число в выражении pgfmath".to_owned());
        }
        // Scientific exponent only when followed by optional sign + digit(s).
        if matches!(self.peek(), Some(b'e' | b'E')) {
            let mut look = self.pos + 1;
            if matches!(self.bytes.get(look), Some(b'+' | b'-')) {
                look += 1;
            }
            if self.bytes.get(look).is_some_and(u8::is_ascii_digit) {
                self.pos = look + 1;
                while self.peek().is_some_and(|c| c.is_ascii_digit()) {
                    self.pos += 1;
                }
            }
        }
        let num_str = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| "Некорректная UTF-8 последовательность в числе".to_owned())?;
        if !self.active {
            return Ok(0.0);
        }
        let val = num_str
            .parse::<f64>()
            .map_err(|_| format!("Некорректное число '{num_str}'"))?;
        ensure_finite(val, num_str)
    }

    fn parse_array_literal_index(&mut self) -> Result<f64, String> {
        self.enter_nested()?;
        let res = self.parse_array_literal_index_inner();
        self.exit_nested();
        res
    }

    fn parse_array_literal_index_inner(&mut self) -> Result<f64, String> {
        // Opening '{' guaranteed by caller.
        self.pos += 1;
        let mut elems = Vec::new();
        self.skip_ws();
        if self.peek() != Some(b'}') {
            loop {
                let elem = self.parse_expr_with_rad_suffix()?;
                elems.push(elem);
                self.skip_ws();
                match self.peek() {
                    Some(b',') => self.pos += 1,
                    Some(b'}') => break,
                    _ => return Err("Ожидалась ',' или '}' в массиве pgfmath".to_owned()),
                }
            }
        }
        if self.peek() != Some(b'}') {
            return Err("Незакрытый массив '{...}' в выражении pgfmath".to_owned());
        }
        self.pos += 1;
        self.skip_ws();
        if self.peek() != Some(b'[') {
            return Err("Ожидался индекс '[i]' после литерала массива".to_owned());
        }
        let idx_val = self.parse_bracket_index()?;
        if !self.active {
            return Ok(0.0);
        }
        index_slice(&elems, idx_val, "литерал массива")
    }

    fn parse_bracket_index(&mut self) -> Result<f64, String> {
        self.pos += 1; // '['
        self.enter_nested()?;
        let idx = self.parse_expr_with_rad_suffix();
        self.exit_nested();
        let idx = idx?;
        self.skip_ws();
        if self.peek() != Some(b']') {
            return Err("Незакрытая квадратная скобка '[...]' в выражении pgfmath".to_owned());
        }
        self.pos += 1;
        Ok(idx)
    }

    fn parse_param_primary(&mut self) -> Result<f64, String> {
        let start = self.pos;
        self.pos += 1; // '#'
        while self.peek().is_some_and(|c| c.is_ascii_digit()) {
            self.pos += 1;
        }
        if self.pos == start + 1 {
            return Err("Ожидался номер параметра после '#'".to_owned());
        }
        let name = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| "Некорректное имя параметра".to_owned())?;
        if !self.active {
            return Ok(0.0);
        }
        self.env
            .lookup_var(name)
            .ok_or_else(|| format!("Неизвестный параметр функции '{name}'"))
    }

    fn parse_macro_primary(&mut self) -> Result<f64, String> {
        let Some((seq, after_seq)) = read_control_seq(self.bytes, self.pos) else {
            return Err("Некорректный макрос в выражении pgfmath".to_owned());
        };
        let mut end = after_seq;
        // Include trailing digits for TikZ `let` macros (\x1, \y1, \n1, \p1) or known vars.
        if seq.iter().all(u8::is_ascii_alphabetic) {
            let mut dig_end = end;
            while self.bytes.get(dig_end).is_some_and(u8::is_ascii_digit) {
                dig_end += 1;
            }
            if dig_end > end {
                let candidate = std::str::from_utf8(&self.bytes[self.pos..dig_end]).unwrap_or("");
                let is_let_var = matches!(seq, b"x" | b"y" | b"n" | b"p");
                if is_let_var
                    || self.env.vars.contains_key(candidate)
                    || self.env.raw_macros.contains_key(candidate)
                    || self.env.arrays.contains_key(candidate)
                {
                    end = dig_end;
                }
            }
        }
        let name = std::str::from_utf8(&self.bytes[self.pos..end])
            .map_err(|_| "Некорректное имя макроса".to_owned())?;
        self.pos = end;
        self.skip_ws();

        if self.peek() == Some(b'[') {
            let idx = self.parse_bracket_index()?;
            if !self.active {
                return Ok(0.0);
            }
            let arr = self
                .env
                .lookup_array(name)
                .ok_or_else(|| format!("Неизвестный массив '{name}'"))?;
            return index_slice(arr, idx, name);
        }

        if self.peek() == Some(b'(') {
            return self.parse_call_after_name(name);
        }

        if !self.active {
            return Ok(0.0);
        }

        if let Some(val) = self.env.lookup_var(name) {
            return ensure_finite(val, name);
        }

        if let Some((canonical, raw_body)) = self.env.lookup_raw_macro(name) {
            let key = canonical.to_owned();
            if self.visiting.iter().any(|v| v == &key) {
                return Err(format!("Циклическая ссылка на макрос '{key}'"));
            }
            self.visiting.push(key);
            let eval_res = eval_pgfmath_inner(raw_body, self.env, self.visiting, self.depth + 1);
            self.visiting.pop();
            return eval_res;
        }

        if let Some(user_fn) = self.env.lookup_fn(name).cloned()
            && user_fn.params.is_empty()
        {
            return self.call_user_fn(&user_fn, &[]);
        }

        Err(format!("Неизвестный макрос '{name}' в выражении pgfmath"))
    }

    fn parse_ident_or_call(&mut self) -> Result<f64, String> {
        let start = self.pos;
        while self
            .peek()
            .is_some_and(|c| c.is_ascii_alphanumeric() || c == b'_')
        {
            self.pos += 1;
        }
        let ident = std::str::from_utf8(&self.bytes[start..self.pos])
            .map_err(|_| "Некорректный идентификатор".to_owned())?;
        self.skip_ws();

        if self.peek() == Some(b'(') {
            return self.parse_call_after_name(ident);
        }

        if self.peek() == Some(b'[') {
            let idx = self.parse_bracket_index()?;
            if !self.active {
                return Ok(0.0);
            }
            let arr = self
                .env
                .lookup_array(ident)
                .ok_or_else(|| format!("Неизвестный массив '{ident}'"))?;
            return index_slice(arr, idx, ident);
        }

        if !self.active {
            return Ok(0.0);
        }

        match ident {
            "pi" => return Ok(PI),
            "e" => return Ok(E),
            _ => {}
        }

        if let Some(val) = self.env.lookup_var(ident) {
            return ensure_finite(val, ident);
        }

        if let Some((canonical, raw_body)) = self.env.lookup_raw_macro(ident) {
            let key = canonical.to_owned();
            if self.visiting.iter().any(|v| v == &key) {
                return Err(format!("Циклическая ссылка на макрос '{key}'"));
            }
            self.visiting.push(key);
            let eval_res = eval_pgfmath_inner(raw_body, self.env, self.visiting, self.depth + 1);
            self.visiting.pop();
            return eval_res;
        }

        if let Some(user_fn) = self.env.lookup_fn(ident).cloned()
            && user_fn.params.is_empty()
        {
            return self.call_user_fn(&user_fn, &[]);
        }

        Err(format!(
            "Неизвестный идентификатор '{ident}' в выражении pgfmath"
        ))
    }

    fn parse_call_after_name(&mut self, name: &str) -> Result<f64, String> {
        // Opening '(' already verified by caller.
        self.pos += 1;
        self.enter_nested()?;
        let res = self.parse_call_args_and_eval(name);
        self.exit_nested();
        res
    }

    fn parse_call_args_and_eval(&mut self, name: &str) -> Result<f64, String> {
        if name == "ifthenelse" {
            let cond = self.parse_expr_with_rad_suffix()?;
            self.expect_comma("ifthenelse")?;
            let prev_active = self.active;
            let cond_true = prev_active && cond != 0.0;

            self.active = cond_true;
            let then_val = self.parse_expr_with_rad_suffix();
            self.active = prev_active;
            let then_val = then_val?;

            self.expect_comma("ifthenelse")?;

            self.active = prev_active && !cond_true;
            let else_val = self.parse_expr_with_rad_suffix();
            self.active = prev_active;
            let else_val = else_val?;

            self.expect_rparen("ifthenelse")?;
            return Ok(if cond_true { then_val } else { else_val });
        }

        let mut args = Vec::new();
        self.skip_ws();
        if self.peek() != Some(b')') {
            loop {
                let arg = self.parse_expr_with_rad_suffix()?;
                args.push(arg);
                self.skip_ws();
                match self.peek() {
                    Some(b',') => self.pos += 1,
                    Some(b')') => break,
                    _ => return Err(format!("Ожидалась ',' или ')' при вызове '{name}'")),
                }
            }
        }
        self.expect_rparen(name)?;

        if !self.active {
            return Ok(0.0);
        }

        if let Some(val) = eval_builtin_fn(name, &args)? {
            return ensure_finite(val, name);
        }

        if let Some(user_fn) = self.env.lookup_fn(name).cloned() {
            return self.call_user_fn(&user_fn, &args);
        }

        Err(format!("Неизвестная функция '{name}' в выражении pgfmath"))
    }

    fn expect_comma(&mut self, fn_name: &str) -> Result<(), String> {
        self.skip_ws();
        if self.peek() == Some(b',') {
            self.pos += 1;
            Ok(())
        } else {
            Err(format!("Ожидалась ',' в аргументах '{fn_name}'"))
        }
    }

    fn expect_rparen(&mut self, fn_name: &str) -> Result<(), String> {
        self.skip_ws();
        if self.peek() == Some(b')') {
            self.pos += 1;
            Ok(())
        } else {
            Err(format!("Незакрытая '(' в вызове '{fn_name}'"))
        }
    }

    fn call_user_fn(&mut self, user_fn: &UserMathFn, args: &[f64]) -> Result<f64, String> {
        if args.len() != user_fn.params.len() {
            return Err(format!(
                "Функция '{}' ожидает {} арг., передано {}",
                user_fn.name,
                user_fn.params.len(),
                args.len()
            ));
        }
        let fn_key = format!("fn:{}", user_fn.name);
        if self.visiting.iter().any(|v| v == &fn_key) {
            return Err(format!(
                "Циклический вызов функции '{}' в выражении pgfmath",
                user_fn.name
            ));
        }
        let mut child_env = self.env.clone();
        for (param, &val) in user_fn.params.iter().zip(args.iter()) {
            child_env.vars.insert(param.clone(), val);
            // Allow referencing parameter without leading backslash when declared as `\a`.
            if let Some(stripped) = param.strip_prefix('\\') {
                child_env.vars.entry(stripped.to_owned()).or_insert(val);
            }
        }
        self.visiting.push(fn_key);
        let res = eval_pgfmath_inner(
            &user_fn.body_expr,
            &child_env,
            self.visiting,
            self.depth + 1,
        );
        self.visiting.pop();
        res
    }
}

fn index_slice(slice: &[f64], raw_idx: f64, label: &str) -> Result<f64, String> {
    if !raw_idx.is_finite() || raw_idx < 0.0 {
        return Err(format!("Некорректный индекс {raw_idx} для '{label}'"));
    }
    let idx = raw_idx.trunc() as usize;
    slice
        .get(idx)
        .copied()
        .ok_or_else(|| format!("Индекс {idx} вне границ '{label}' (длина {})", slice.len()))
}

fn expect_arity(name: &str, args: &[f64], expected: usize) -> Result<(), String> {
    if args.len() == expected {
        Ok(())
    } else {
        Err(format!(
            "Функция '{name}' ожидает {expected} арг., передано {}",
            args.len()
        ))
    }
}

fn eval_builtin_fn(name: &str, args: &[f64]) -> Result<Option<f64>, String> {
    let res = match name {
        "sin" => {
            expect_arity(name, args, 1)?;
            args[0].to_radians().sin()
        }
        "cos" => {
            expect_arity(name, args, 1)?;
            args[0].to_radians().cos()
        }
        "tan" => {
            expect_arity(name, args, 1)?;
            let (s, c) = args[0].to_radians().sin_cos();
            if c.abs() < TRIG_ZERO_EPS {
                return Err(format!("tan({}) не определён (cos ≈ 0)", args[0]));
            }
            s / c
        }
        "cot" => {
            expect_arity(name, args, 1)?;
            let (s, c) = args[0].to_radians().sin_cos();
            if s.abs() < TRIG_ZERO_EPS {
                return Err(format!("cot({}) не определён (sin ≈ 0)", args[0]));
            }
            c / s
        }
        "sec" => {
            expect_arity(name, args, 1)?;
            let c = args[0].to_radians().cos();
            if c.abs() < TRIG_ZERO_EPS {
                return Err(format!("sec({}) не определён (cos ≈ 0)", args[0]));
            }
            1.0 / c
        }
        "cosec" => {
            expect_arity(name, args, 1)?;
            let s = args[0].to_radians().sin();
            if s.abs() < TRIG_ZERO_EPS {
                return Err(format!("cosec({}) не определён (sin ≈ 0)", args[0]));
            }
            1.0 / s
        }
        "asin" => {
            expect_arity(name, args, 1)?;
            if !(-1.0..=1.0).contains(&args[0]) {
                return Err(format!("asin({}) вне области определения [-1, 1]", args[0]));
            }
            args[0].asin().to_degrees()
        }
        "acos" => {
            expect_arity(name, args, 1)?;
            if !(-1.0..=1.0).contains(&args[0]) {
                return Err(format!("acos({}) вне области определения [-1, 1]", args[0]));
            }
            args[0].acos().to_degrees()
        }
        "atan" => {
            expect_arity(name, args, 1)?;
            args[0].atan().to_degrees()
        }
        "atan2" => {
            expect_arity(name, args, 2)?;
            args[0].atan2(args[1]).to_degrees()
        }
        "rad" => {
            expect_arity(name, args, 1)?;
            args[0].to_radians()
        }
        "deg" => {
            expect_arity(name, args, 1)?;
            args[0].to_degrees()
        }
        "abs" => {
            expect_arity(name, args, 1)?;
            args[0].abs()
        }
        "round" => {
            expect_arity(name, args, 1)?;
            args[0].round()
        }
        "floor" => {
            expect_arity(name, args, 1)?;
            args[0].floor()
        }
        "ceil" => {
            expect_arity(name, args, 1)?;
            args[0].ceil()
        }
        "int" => {
            expect_arity(name, args, 1)?;
            args[0].trunc()
        }
        "real" => {
            expect_arity(name, args, 1)?;
            args[0]
        }
        "mod" => {
            expect_arity(name, args, 2)?;
            if args[1] == 0.0 {
                return Err("Деление на ноль в mod".to_owned());
            }
            args[0] - args[1] * (args[0] / args[1]).trunc()
        }
        "Mod" => {
            expect_arity(name, args, 2)?;
            if args[1] == 0.0 {
                return Err("Деление на ноль в Mod".to_owned());
            }
            args[0] - args[1] * (args[0] / args[1]).floor()
        }
        "min" => {
            if args.is_empty() {
                return Err("Функция 'min' требует хотя бы 1 аргумент".to_owned());
            }
            args.iter().copied().fold(f64::INFINITY, f64::min)
        }
        "max" => {
            if args.is_empty() {
                return Err("Функция 'max' требует хотя бы 1 аргумент".to_owned());
            }
            args.iter().copied().fold(f64::NEG_INFINITY, f64::max)
        }
        "sqrt" => {
            expect_arity(name, args, 1)?;
            if args[0] < 0.0 {
                return Err(format!("sqrt({}) от отрицательного числа", args[0]));
            }
            args[0].sqrt()
        }
        "pow" => {
            expect_arity(name, args, 2)?;
            args[0].powf(args[1])
        }
        "exp" => {
            expect_arity(name, args, 1)?;
            args[0].exp()
        }
        "ln" => {
            expect_arity(name, args, 1)?;
            if args[0] <= 0.0 {
                return Err(format!("ln({}) вне области определения (x > 0)", args[0]));
            }
            args[0].ln()
        }
        "log10" => {
            expect_arity(name, args, 1)?;
            if args[0] <= 0.0 {
                return Err(format!(
                    "log10({}) вне области определения (x > 0)",
                    args[0]
                ));
            }
            args[0].log10()
        }
        "log2" => {
            expect_arity(name, args, 1)?;
            if args[0] <= 0.0 {
                return Err(format!("log2({}) вне области определения (x > 0)", args[0]));
            }
            args[0].log2()
        }
        "veclen" => {
            expect_arity(name, args, 2)?;
            args[0].hypot(args[1])
        }
        "sign" => {
            expect_arity(name, args, 1)?;
            if args[0] > 0.0 {
                1.0
            } else if args[0] < 0.0 {
                -1.0
            } else {
                0.0
            }
        }
        _ => return Ok(None),
    };
    Ok(Some(res))
}

struct PendingMacro {
    name: String,
    expr: String,
    truncate: bool,
}

/// Extract `\pgfmathsetmacro`, `\pgfmathtruncatemacro`, `\pgfmathdeclarefunction`, and
/// numeric `\def\var{expr}` definitions from TeX/TikZ source text.
///
/// Comments, `\verb`, and verbatim environments are skipped. Non-cyclic forward references
/// are resolved in a bounded fixed-point pass; unresolved or cyclic macro expressions remain
/// in [`PgfMathEnv::raw_macros`] so evaluation rejects cycles explicitly.
#[must_use]
pub fn parse_macro_defs_from_source(source: &str) -> PgfMathEnv {
    let bytes = source.as_bytes();
    let mut env = PgfMathEnv::new();
    let mut pending: Vec<PendingMacro> = Vec::new();
    let mut pos = 0usize;

    while pos < bytes.len() {
        match bytes[pos] {
            b'%' if !is_escaped(bytes, pos) => {
                pos = skip_comment_line(bytes, pos);
                continue;
            }
            b'\\' => {
                if let Some(after_verb) = skip_verb(bytes, pos) {
                    pos = after_verb;
                    continue;
                }
                if let Some((_, after_verbatim)) = skip_verbatim_env(bytes, pos) {
                    pos = after_verbatim;
                    continue;
                }
                if let Some((cmd, after_cmd)) = read_control_seq(bytes, pos) {
                    match cmd {
                        b"pgfmathsetmacro" | b"pgfmathtruncatemacro" => {
                            let truncate = cmd == b"pgfmathtruncatemacro";
                            if let Some((name, expr, next_pos)) =
                                parse_setmacro_args(source, bytes, after_cmd)
                            {
                                env.raw_macros.insert(name.clone(), expr.clone());
                                pending.push(PendingMacro {
                                    name,
                                    expr,
                                    truncate,
                                });
                                pos = next_pos;
                                continue;
                            }
                        }
                        b"pgfmathdeclarefunction" => {
                            if let Some((user_fn, next_pos)) =
                                parse_declare_function_args(source, bytes, after_cmd)
                            {
                                env.functions.insert(user_fn.name.clone(), user_fn);
                                pos = next_pos;
                                continue;
                            }
                        }
                        b"def" => {
                            if let Some((name, expr, next_pos)) =
                                parse_def_macro_args(source, bytes, after_cmd)
                            {
                                if looks_like_math_macro(&expr) {
                                    env.raw_macros.insert(name.clone(), expr.clone());
                                    pending.push(PendingMacro {
                                        name,
                                        expr,
                                        truncate: false,
                                    });
                                }
                                pos = next_pos;
                                continue;
                            }
                        }
                        _ => {}
                    }
                    pos = after_cmd;
                    continue;
                }
                pos += 1;
            }
            _ => pos += 1,
        }
    }

    // Resolve array literals first and run bounded fixed-point pass for scalar macros.
    let mut scalar_pending = Vec::new();
    for item in pending {
        if let Some(elems) = try_parse_array_literal(&item.expr, &env) {
            env.arrays.insert(item.name.clone(), elems);
            env.raw_macros.remove(&item.name);
        } else {
            scalar_pending.push(item);
        }
    }

    let max_rounds = scalar_pending.len().clamp(1, MAX_EXPR_DEPTH);
    for _ in 0..max_rounds {
        let mut progressed = false;
        let mut remaining = Vec::new();
        for item in scalar_pending {
            // Temporarily hide the macro itself while checking if dependencies are resolved.
            let saved = env.raw_macros.remove(&item.name);
            match eval_pgfmath(&item.expr, &env) {
                Ok(raw_val) => {
                    let val = if item.truncate {
                        raw_val.trunc()
                    } else {
                        raw_val
                    };
                    env.vars.insert(item.name, val);
                    progressed = true;
                }
                Err(_) => {
                    if let Some(expr) = saved {
                        env.raw_macros.insert(item.name.clone(), expr);
                    }
                    remaining.push(item);
                }
            }
        }
        scalar_pending = remaining;
        if !progressed || scalar_pending.is_empty() {
            break;
        }
    }

    env
}

fn parse_setmacro_args(
    source: &str,
    bytes: &[u8],
    mut pos: usize,
) -> Option<(String, String, usize)> {
    pos = skip_ws_and_comments(bytes, pos);
    if bytes.get(pos) == Some(&b'*') {
        pos = skip_ws_and_comments(bytes, pos + 1);
    }
    let (name, after_name) = if bytes.get(pos) == Some(&b'{') {
        let end = scan_balanced_braces(bytes, pos)?;
        let inner = source.get(pos + 1..end - 1)?.trim();
        (inner.to_owned(), end)
    } else if let Some((seq, end)) = read_control_seq(bytes, pos) {
        let name = format!("\\{}", std::str::from_utf8(seq).ok()?);
        (name, end)
    } else {
        return None;
    };
    if name.is_empty() {
        return None;
    }
    let expr_start = skip_ws_and_comments(bytes, after_name);
    if bytes.get(expr_start) != Some(&b'{') {
        return None;
    }
    let expr_end = scan_balanced_braces(bytes, expr_start)?;
    let expr = source.get(expr_start + 1..expr_end - 1)?.trim().to_owned();
    Some((name, expr, expr_end))
}

fn parse_def_macro_args(
    source: &str,
    bytes: &[u8],
    mut pos: usize,
) -> Option<(String, String, usize)> {
    pos = skip_ws_and_comments(bytes, pos);
    let (seq, after_seq) = read_control_seq(bytes, pos)?;
    if !seq.iter().all(u8::is_ascii_alphabetic) {
        return None;
    }
    let name = format!("\\{}", std::str::from_utf8(seq).ok()?);
    let body_start = skip_ws_and_comments(bytes, after_seq);
    // Require immediate '{' so parameterized macros `\def\foo#1{...}` are skipped.
    if bytes.get(body_start) != Some(&b'{') {
        return None;
    }
    let body_end = scan_balanced_braces(bytes, body_start)?;
    let body = source.get(body_start + 1..body_end - 1)?.trim().to_owned();
    Some((name, body, body_end))
}

fn parse_declare_function_args(
    source: &str,
    bytes: &[u8],
    mut pos: usize,
) -> Option<(UserMathFn, usize)> {
    pos = skip_ws_and_comments(bytes, pos);
    if bytes.get(pos) == Some(&b'*') {
        pos = skip_ws_and_comments(bytes, pos + 1);
    }
    if bytes.get(pos) != Some(&b'{') {
        return None;
    }
    let name_end = scan_balanced_braces(bytes, pos)?;
    let name = source.get(pos + 1..name_end - 1)?.trim().to_owned();
    if name.is_empty() {
        return None;
    }

    let arity_start = skip_ws_and_comments(bytes, name_end);
    if bytes.get(arity_start) != Some(&b'{') {
        return None;
    }
    let arity_end = scan_balanced_braces(bytes, arity_start)?;
    let arity_str = source.get(arity_start + 1..arity_end - 1)?.trim();
    let arity: usize = arity_str.parse().ok()?;
    if arity > 16 {
        return None;
    }

    let body_start = skip_ws_and_comments(bytes, arity_end);
    if bytes.get(body_start) != Some(&b'{') {
        return None;
    }
    let body_end = scan_balanced_braces(bytes, body_start)?;
    let raw_body = source.get(body_start + 1..body_end - 1)?.trim();
    let body_expr = extract_pgfmathparse_body(raw_body);
    let params = (1..=arity).map(|i| format!("#{i}")).collect();
    Some((
        UserMathFn {
            name,
            params,
            body_expr,
        },
        body_end,
    ))
}

fn extract_pgfmathparse_body(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("\\pgfmathparse") {
        let bytes = rest.as_bytes();
        let start = skip_ws_and_comments(bytes, 0);
        if bytes.get(start) == Some(&b'{')
            && let Some(end) = scan_balanced_braces(bytes, start)
        {
            return rest[start + 1..end - 1].trim().to_owned();
        }
    }
    trimmed.to_owned()
}

fn looks_like_math_macro(expr: &str) -> bool {
    let s = expr.trim();
    let Some(first) = s.as_bytes().first().copied() else {
        return false;
    };
    first.is_ascii_digit()
        || matches!(first, b'\\' | b'+' | b'-' | b'.' | b'(' | b'{')
        || s == "pi"
        || s == "e"
}

fn try_parse_array_literal(expr: &str, env: &PgfMathEnv) -> Option<Vec<f64>> {
    let trimmed = expr.trim();
    if !(trimmed.starts_with('{') && trimmed.ends_with('}')) {
        return None;
    }
    let inner = strip_outer_braces(trimmed).trim();
    if !inner.contains(',') {
        return None;
    }
    let parts = split_top_level_commas(inner);
    if parts.len() < 2 {
        return None;
    }
    let mut vals = Vec::with_capacity(parts.len());
    for part in parts {
        vals.push(eval_pgfmath(part, env).ok()?);
    }
    Some(vals)
}

pub(crate) fn split_top_level_commas(raw: &str) -> Vec<&str> {
    let bytes = raw.as_bytes();
    let mut parts = Vec::new();
    let mut start = 0usize;
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut bracket_depth = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        match b {
            b'{' => brace_depth += 1,
            b'}' => brace_depth = brace_depth.saturating_sub(1),
            b'(' => paren_depth += 1,
            b')' => paren_depth = paren_depth.saturating_sub(1),
            b'[' => bracket_depth += 1,
            b']' => bracket_depth = bracket_depth.saturating_sub(1),
            b',' if brace_depth == 0 && paren_depth == 0 && bracket_depth == 0 => {
                parts.push(raw[start..i].trim());
                start = i + 1;
            }
            _ => {}
        }
    }
    if start <= raw.len() {
        parts.push(raw[start..].trim());
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::*;

    fn assert_close(a: f64, b: f64, eps: f64) {
        assert!((a - b).abs() <= eps, "expected {a} ≈ {b} (eps={eps})");
    }

    #[test]
    fn evaluates_precedence_power_and_unary() {
        let env = PgfMathEnv::default();
        assert_close(eval_pgfmath("2 + 3 * 4", &env).expect("ok"), 14.0, 1e-9);
        assert_close(eval_pgfmath("2^3^2", &env).expect("ok"), 512.0, 1e-9);
        assert_close(eval_pgfmath("-2^2", &env).expect("ok"), -4.0, 1e-9);
        assert_close(eval_pgfmath("(-2)^2", &env).expect("ok"), 4.0, 1e-9);
        assert_close(eval_pgfmath("2^-3", &env).expect("ok"), 0.125, 1e-9);
    }

    #[test]
    fn evaluates_comparisons_logicals_and_short_circuit_conditionals() {
        let env = PgfMathEnv::default();
        assert_close(
            eval_pgfmath("3 > 2 && 4 <= 4", &env).expect("ok"),
            1.0,
            1e-9,
        );
        assert_close(
            eval_pgfmath("3 == 2 || !(1 == 2)", &env).expect("ok"),
            1.0,
            1e-9,
        );
        assert_close(
            eval_pgfmath("0 ? 1/0 : 42", &env).expect("short-circuit"),
            42.0,
            1e-9,
        );
        assert_close(
            eval_pgfmath("ifthenelse(1, 7, 1/0)", &env).expect("short-circuit"),
            7.0,
            1e-9,
        );
        assert_close(
            eval_pgfmath("1 != 2 ? 10 : 20", &env).expect("ok"),
            10.0,
            1e-9,
        );
    }

    #[test]
    fn evaluates_degree_trig_radian_suffix_and_math_functions() {
        let env = PgfMathEnv::default();
        assert_close(eval_pgfmath("sin(30)", &env).expect("ok"), 0.5, 1e-9);
        assert_close(eval_pgfmath("cos(60)", &env).expect("ok"), 0.5, 1e-9);
        assert_close(eval_pgfmath("tan(45)", &env).expect("ok"), 1.0, 1e-9);
        assert_close(eval_pgfmath("cot(45)", &env).expect("ok"), 1.0, 1e-9);
        assert_close(eval_pgfmath("sec(60)", &env).expect("ok"), 2.0, 1e-9);
        assert_close(eval_pgfmath("cosec(30)", &env).expect("ok"), 2.0, 1e-9);
        assert_close(
            eval_pgfmath("sin(pi/4 r)", &env).expect("rad suffix"),
            std::f64::consts::FRAC_1_SQRT_2,
            1e-9,
        );
        assert_close(eval_pgfmath("cos(pi r)", &env).expect("ok"), -1.0, 1e-9);
        assert_close(eval_pgfmath("asin(0.5)", &env).expect("ok"), 30.0, 1e-9);
        assert_close(eval_pgfmath("acos(0.5)", &env).expect("ok"), 60.0, 1e-9);
        assert_close(eval_pgfmath("atan(1)", &env).expect("ok"), 45.0, 1e-9);
        assert_close(eval_pgfmath("atan2(1, 1)", &env).expect("ok"), 45.0, 1e-9);
        assert_close(eval_pgfmath("deg(pi)", &env).expect("ok"), 180.0, 1e-9);
        assert_close(eval_pgfmath("rad(180)", &env).expect("ok"), PI, 1e-9);
        assert_close(eval_pgfmath("abs(-3.5)", &env).expect("ok"), 3.5, 1e-9);
        assert_close(eval_pgfmath("round(2.6)", &env).expect("ok"), 3.0, 1e-9);
        assert_close(eval_pgfmath("floor(2.9)", &env).expect("ok"), 2.0, 1e-9);
        assert_close(eval_pgfmath("ceil(2.1)", &env).expect("ok"), 3.0, 1e-9);
        assert_close(eval_pgfmath("int(-3.9)", &env).expect("ok"), -3.0, 1e-9);
        assert_close(eval_pgfmath("real(4)", &env).expect("ok"), 4.0, 1e-9);
        assert_close(eval_pgfmath("mod(-10, 3)", &env).expect("ok"), -1.0, 1e-9);
        assert_close(eval_pgfmath("Mod(-10, 3)", &env).expect("ok"), 2.0, 1e-9);
        assert_close(eval_pgfmath("min(5, -2, 3)", &env).expect("ok"), -2.0, 1e-9);
        assert_close(eval_pgfmath("max(5, -2, 9)", &env).expect("ok"), 9.0, 1e-9);
        assert_close(eval_pgfmath("sqrt(9)", &env).expect("ok"), 3.0, 1e-9);
        assert_close(eval_pgfmath("pow(2, 5)", &env).expect("ok"), 32.0, 1e-9);
        assert_close(eval_pgfmath("exp(1)", &env).expect("ok"), E, 1e-9);
        assert_close(eval_pgfmath("ln(e)", &env).expect("ok"), 1.0, 1e-9);
        assert_close(eval_pgfmath("log10(1000)", &env).expect("ok"), 3.0, 1e-9);
        assert_close(eval_pgfmath("log2(16)", &env).expect("ok"), 4.0, 1e-9);
        assert_close(eval_pgfmath("veclen(3, 4)", &env).expect("ok"), 5.0, 1e-9);
        assert_close(eval_pgfmath("sign(-7)", &env).expect("ok"), -1.0, 1e-9);
        assert_close(eval_pgfmath("sign(0)", &env).expect("ok"), 0.0, 1e-9);
        assert_close(eval_pgfmath("sign(7)", &env).expect("ok"), 1.0, 1e-9);
    }

    #[test]
    fn evaluates_tex_lengths_and_array_indexing() {
        let mut env = PgfMathEnv::default();
        env.arrays
            .insert("\\vals".to_owned(), vec![10.0, 20.0, 30.0]);
        assert_close(
            eval_pgfmath("{10,20,30}[1]", &env).expect("array literal"),
            20.0,
            1e-9,
        );
        assert_close(
            eval_pgfmath("\\vals[2]", &env).expect("named array"),
            30.0,
            1e-9,
        );
        assert_close(eval_pgfmath("1cm + 5mm", &env).expect("ok"), 1.5, 1e-9);
        assert_close(eval_pgfmath("72.27pt", &env).expect("ok"), 2.54, 1e-6);
        assert_close(eval_pgfmath("72bp", &env).expect("ok"), 2.54, 1e-6);
        assert_close(eval_pgfmath("2in", &env).expect("ok"), 5.08, 1e-9);
        assert_close(eval_pgfmath("28.4527559pt", &env).expect("ok"), 1.0, 1e-6);
    }

    #[test]
    fn extracts_preamble_macros_and_declared_functions() {
        let src = r#"
\pgfmathsetmacro{\R}{2.5}
\pgfmathtruncatemacro{\N}{3.9}
\pgfmathdeclarefunction{sqadd}{2}{\pgfmathparse{#1^2 + #2}}
\def\offset{1.5}
\def\title{Not math}
% \pgfmathsetmacro{\ignored}{99}
\begin{verbatim}
\pgfmathsetmacro{\ignoredverb}{88}
\end{verbatim}
\pgfmathsetmacro{\derived}{\R + \offset}
"#;
        let env = parse_macro_defs_from_source(src);
        assert_close(env.vars["\\R"], 2.5, 1e-9);
        assert_close(env.vars["\\N"], 3.0, 1e-9);
        assert_close(env.vars["\\offset"], 1.5, 1e-9);
        assert_close(env.vars["\\derived"], 4.0, 1e-9);
        assert!(!env.vars.contains_key("\\ignored"));
        assert!(!env.vars.contains_key("\\ignoredverb"));
        assert_close(
            eval_pgfmath("sqadd(3, 4)", &env).expect("user fn"),
            13.0,
            1e-9,
        );
    }

    #[test]
    fn rejects_div_by_zero_non_finite_cycles_and_excessive_depth() {
        let env = PgfMathEnv::default();
        assert!(eval_pgfmath("1 / 0", &env).is_err());
        assert!(eval_pgfmath("sqrt(-1)", &env).is_err());
        assert!(eval_pgfmath("tan(90)", &env).is_err());
        assert!(eval_pgfmath("exp(10000)", &env).is_err());

        let deep = format!(
            "{}1{}",
            "(".repeat(MAX_EXPR_DEPTH + 1),
            ")".repeat(MAX_EXPR_DEPTH + 1)
        );
        assert!(eval_pgfmath(&deep, &env).is_err());

        let cyclic_src = r#"
\pgfmathsetmacro{\a}{\b + 1}
\pgfmathsetmacro{\b}{\a + 1}
"#;
        let cyclic_env = parse_macro_defs_from_source(cyclic_src);
        assert!(eval_pgfmath("\\a", &cyclic_env).is_err());

        let mut fn_cycle = PgfMathEnv::default();
        fn_cycle.functions.insert(
            "loop".to_owned(),
            UserMathFn {
                name: "loop".to_owned(),
                params: vec!["#1".to_owned()],
                body_expr: "loop(#1)".to_owned(),
            },
        );
        assert!(eval_pgfmath("loop(1)", &fn_cycle).is_err());
    }
}
