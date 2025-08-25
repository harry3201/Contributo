from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
import asyncio
import json
import os
import hashlib
from pathlib import Path
from typing import List, Dict, Any, Optional
import numpy as np
from sentence_transformers import SentenceTransformer
import faiss
import pickle
import fnmatch
from dataclasses import dataclass, asdict
import aiofiles
import logging
import requests
import time
import uuid
from datetime import datetime
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
import tiktoken
import re

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="Contributo - AI-Powered Codebase Assistant", 
    version="1.0.0",
    description="Smart code exploration and contribution assistant"
)

# Enhanced CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@dataclass
class CodeChunk:
    id: str
    file_path: str
    content: str
    start_line: int
    end_line: int
    chunk_type: str  # 'function', 'class', 'import', 'interface', 'component', 'other'
    language: str
    complexity_score: float
    dependencies: List[str]
    exports: List[str]
    created_at: str
    file_hash: str

@dataclass
class IndexStats:
    total_files: int
    total_chunks: int
    languages: Dict[str, int]
    chunk_types: Dict[str, int]
    avg_complexity: float
    total_lines: int
    last_updated: str

class DatabaseManager:
    def __init__(self, db_path: str = "contributo.db"):
        self.db_path = db_path
        self.init_db()
    
    def init_db(self):
        """Initialize SQLite database for caching and analytics"""
        conn = sqlite3.connect(self.db_path)
        cursor = conn.cursor()
        
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS repositories (
                id TEXT PRIMARY KEY,
                path TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                last_indexed TIMESTAMP,
                total_files INTEGER,
                total_chunks INTEGER,
                status TEXT DEFAULT 'active'
            )
        """)
        
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS search_history (
                id TEXT PRIMARY KEY,
                repo_id TEXT,
                query TEXT,
                results_count INTEGER,
                timestamp TIMESTAMP,
                execution_time REAL,
                FOREIGN KEY (repo_id) REFERENCES repositories (id)
            )
        """)
        
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_feedback (
                id TEXT PRIMARY KEY,
                repo_id TEXT,
                query TEXT,
                response TEXT,
                rating INTEGER,
                feedback TEXT,
                timestamp TIMESTAMP,
                FOREIGN KEY (repo_id) REFERENCES repositories (id)
            )
        """)
        
        conn.commit()
        conn.close()

class AdvancedCodeAnalyzer:
    """Enhanced code analysis with better language support"""
    
    def __init__(self):
        self.language_patterns = {
            'python': {
                'function': r'(?:async\s+)?def\s+(\w+)',
                'class': r'class\s+(\w+)',
                'import': r'(?:from\s+[\w.]+\s+)?import\s+([\w\s,]+)',
                'complexity_markers': ['if', 'for', 'while', 'try', 'except', 'with']
            },
            'javascript': {
                'function': r'(?:async\s+)?(?:function\s+(\w+)|(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?\()',
                'class': r'class\s+(\w+)',
                'component': r'(?:const|function)\s+([A-Z]\w+)',
                'import': r'import\s+.*?from\s+[\'"]([^\'"]+)[\'"]',
                'export': r'export\s+(?:default\s+)?(?:const|let|var|function|class)\s+(\w+)',
                'complexity_markers': ['if', 'for', 'while', 'try', 'catch', 'switch']
            },
            'typescript': {
                'function': r'(?:async\s+)?(?:function\s+(\w+)|(?:const|let)\s+(\w+)\s*:\s*.*?=>)',
                'class': r'class\s+(\w+)',
                'interface': r'interface\s+(\w+)',
                'type': r'type\s+(\w+)',
                'import': r'import\s+.*?from\s+[\'"]([^\'"]+)[\'"]',
                'complexity_markers': ['if', 'for', 'while', 'try', 'catch', 'switch']
            },
            'java': {
                'function': r'(?:public|private|protected)?\s*(?:static\s+)?(?:\w+\s+)*(\w+)\s*\(',
                'class': r'(?:public\s+)?class\s+(\w+)',
                'import': r'import\s+([\w.]+)',
                'complexity_markers': ['if', 'for', 'while', 'try', 'catch', 'switch']
            }
        }

    def detect_language(self, file_path: str, content: str) -> str:
        """Enhanced language detection"""
        ext = Path(file_path).suffix.lower()
        
        language_map = {
            '.py': 'python',
            '.js': 'javascript',
            '.jsx': 'javascript',
            '.ts': 'typescript',
            '.tsx': 'typescript',
            '.java': 'java',
            '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp',
            '.c': 'c', '.h': 'c',
            '.cs': 'csharp',
            '.php': 'php',
            '.rb': 'ruby',
            '.go': 'go',
            '.rs': 'rust',
            '.swift': 'swift',
            '.kt': 'kotlin',
            '.dart': 'dart',
            '.vue': 'vue',
            '.svelte': 'svelte'
        }
        
        return language_map.get(ext, 'text')

    def calculate_complexity(self, content: str, language: str) -> float:
        """Calculate cyclomatic complexity approximation"""
        if language not in self.language_patterns:
            return 1.0
        
        markers = self.language_patterns[language].get('complexity_markers', [])
        complexity = 1  # Base complexity
        
        for marker in markers:
            complexity += content.count(marker)
        
        # Normalize by lines of code
        lines = len([line for line in content.split('\n') if line.strip()])
        return min(complexity / max(lines, 1) * 10, 10.0)  # Cap at 10

    def extract_dependencies(self, content: str, language: str) -> List[str]:
        """Extract dependencies and imports"""
        deps = []
        
        if language in self.language_patterns:
            import_pattern = self.language_patterns[language].get('import')
            if import_pattern:
                matches = re.findall(import_pattern, content, re.MULTILINE)
                deps.extend([match for match in matches if match])
        
        return list(set(deps))

    def extract_exports(self, content: str, language: str) -> List[str]:
        """Extract exported functions, classes, etc."""
        exports = []
        
        if language in self.language_patterns:
            patterns = self.language_patterns[language]
            
            for pattern_type, pattern in patterns.items():
                if pattern_type in ['function', 'class', 'component', 'interface']:
                    matches = re.findall(pattern, content, re.MULTILINE)
                    for match in matches:
                        if isinstance(match, tuple):
                            exports.extend([m for m in match if m])
                        else:
                            exports.append(match)
        
        return list(set(exports))

class SmartCodeIndexer:
    def __init__(self, model_name: str = "all-MiniLM-L6-v2"):
        self.model = SentenceTransformer(model_name)
        self.index = None
        self.chunks: List[CodeChunk] = []
        self.embeddings = None
        self.analyzer = AdvancedCodeAnalyzer()
        self.db = DatabaseManager()
        self.stats = None
        
        # Token counter for better chunking
        try:
            self.tokenizer = tiktoken.get_encoding("cl100k_base")
        except:
            self.tokenizer = None

    def should_ignore_file(self, file_path: Path) -> bool:
        """Enhanced file filtering"""
        ignore_patterns = [
            # Build artifacts
            '*.pyc', '__pycache__', '.git', 'node_modules', '.venv', 'venv',
            'dist', 'build', '.next', '.nuxt', 'out', 'target',
            # Logs and temps
            '*.log', '*.tmp', '.DS_Store', 'Thumbs.db',
            # Dependencies and locks
            'package-lock.json', 'yarn.lock', 'poetry.lock', 'Pipfile.lock',
            '*.min.js', '*.bundle.js', '*.chunk.js',
            # IDE and editors
            '.vscode', '.idea', '*.swp', '*.swo',
            # Testing and coverage
            'coverage', '.pytest_cache', '.coverage', '.nyc_output',
            # Documentation builds
            '_build', 'site', '.docusaurus'
        ]
        
        path_str = str(file_path).lower()
        
        # Check patterns
        for pattern in ignore_patterns:
            if fnmatch.fnmatch(path_str, pattern.lower()) or fnmatch.fnmatch(file_path.name.lower(), pattern.lower()):
                return True
        
        # Size check (skip files > 1MB)
        try:
            if file_path.stat().st_size > 1_000_000:
                return True
        except:
            pass
            
        return False

    def smart_chunk_content(self, file_path: str, content: str) -> List[CodeChunk]:
        """Advanced content chunking with language awareness"""
        language = self.analyzer.detect_language(file_path, content)
        lines = content.split('\n')
        chunks = []
        file_hash = hashlib.md5(content.encode()).hexdigest()
        
        if language in ['python', 'javascript', 'typescript', 'java']:
            chunks.extend(self._chunk_structured_code(file_path, content, lines, language, file_hash))
        else:
            chunks.extend(self._chunk_generic_content(file_path, content, lines, language, file_hash))
        
        return chunks

    def _chunk_structured_code(self, file_path: str, content: str, lines: List[str], language: str, file_hash: str) -> List[CodeChunk]:
        """Chunk code by functions, classes, etc."""
        chunks = []
        current_chunk = []
        chunk_start = 0
        chunk_type = 'other'
        indent_level = 0
        
        patterns = self.analyzer.language_patterns.get(language, {})
        
        for i, line in enumerate(lines):
            stripped = line.strip()
            current_indent = len(line) - len(line.lstrip())
            
            # Detect function/class/component boundaries
            chunk_detected = False
            for pattern_type, pattern in patterns.items():
                if pattern_type in ['function', 'class', 'component', 'interface'] and re.search(pattern, stripped):
                    # Save previous chunk if substantial
                    if current_chunk and len(current_chunk) > 3:
                        chunk_content = '\n'.join(current_chunk)
                        chunks.append(self._create_chunk(
                            file_path, chunk_content, chunk_start, i - 1,
                            chunk_type, language, file_hash
                        ))
                    
                    current_chunk = [line]
                    chunk_start = i
                    chunk_type = pattern_type
                    indent_level = current_indent
                    chunk_detected = True
                    break
            
            if not chunk_detected:
                current_chunk.append(line)
            
            # Handle indentation-based chunking (Python-like)
            if language == 'python' and stripped and current_indent <= indent_level and len(current_chunk) > 10:
                if current_chunk:
                    chunk_content = '\n'.join(current_chunk[:-1])
                    chunks.append(self._create_chunk(
                        file_path, chunk_content, chunk_start, i - 1,
                        chunk_type, language, file_hash
                    ))
                    current_chunk = [line]
                    chunk_start = i
                    chunk_type = 'other'
        
        # Add remaining content
        if current_chunk:
            chunk_content = '\n'.join(current_chunk)
            chunks.append(self._create_chunk(
                file_path, chunk_content, chunk_start, len(lines) - 1,
                chunk_type, language, file_hash
            ))
        
        return chunks

    def _chunk_generic_content(self, file_path: str, content: str, lines: List[str], language: str, file_hash: str) -> List[CodeChunk]:
        """Chunk non-structured content by size and semantics"""
        chunks = []
        chunk_size = 100  # lines
        
        if self.tokenizer:
            # Token-based chunking for better semantic coherence
            tokens = self.tokenizer.encode(content)
            max_tokens = 1000
            
            for i in range(0, len(tokens), max_tokens):
                chunk_tokens = tokens[i:i + max_tokens]
                chunk_content = self.tokenizer.decode(chunk_tokens)
                
                # Find line boundaries
                start_line = content[:content.find(chunk_content)].count('\n') + 1
                end_line = start_line + chunk_content.count('\n')
                
                chunks.append(self._create_chunk(
                    file_path, chunk_content, start_line, end_line,
                    'other', language, file_hash
                ))
        else:
            # Fallback to line-based chunking
            for i in range(0, len(lines), chunk_size):
                chunk_lines = lines[i:i + chunk_size]
                chunk_content = '\n'.join(chunk_lines)
                chunks.append(self._create_chunk(
                    file_path, chunk_content, i + 1, min(i + chunk_size, len(lines)),
                    'other', language, file_hash
                ))
        
        return chunks

    def _create_chunk(self, file_path: str, content: str, start_line: int, end_line: int, chunk_type: str, language: str, file_hash: str) -> CodeChunk:
        """Create a CodeChunk with full analysis"""
        return CodeChunk(
            id=str(uuid.uuid4()),
            file_path=file_path,
            content=content,
            start_line=start_line,
            end_line=end_line,
            chunk_type=chunk_type,
            language=language,
            complexity_score=self.analyzer.calculate_complexity(content, language),
            dependencies=self.analyzer.extract_dependencies(content, language),
            exports=self.analyzer.extract_exports(content, language),
            created_at=datetime.now().isoformat(),
            file_hash=file_hash
        )

    async def index_repository(self, repo_path: str, repo_name: str = None, progress_callback=None) -> Dict[str, Any]:
        """Enhanced repository indexing with analytics"""
        repo_path = Path(repo_path)
        if not repo_path.exists():
            raise ValueError(f"Repository path {repo_path} does not exist")
        
        repo_name = repo_name or repo_path.name
        repo_id = str(uuid.uuid4())
        
        logger.info(f"Starting indexing of {repo_path}")
        
        # Collect files with better filtering
        all_files = []
        for root, dirs, files in os.walk(repo_path):
            # Skip hidden and irrelevant directories
            dirs[:] = [d for d in dirs if not d.startswith('.') and d not in ['node_modules', '__pycache__', 'venv']]
            
            for file in files:
                file_path = Path(root) / file
                if not self.should_ignore_file(file_path):
                    all_files.append(file_path)
        
        logger.info(f"Found {len(all_files)} files to process")
        
        # Process files with threading for better performance
        all_chunks = []
        processed = 0
        language_stats = {}
        chunk_type_stats = {}
        total_lines = 0
        complexity_scores = []
        
        with ThreadPoolExecutor(max_workers=4) as executor:
            futures = []
            
            for file_path in all_files:
                future = executor.submit(self._process_file, file_path, repo_path)
                futures.append(future)
            
            for future in futures:
                try:
                    file_chunks, file_stats = future.result()
                    all_chunks.extend(file_chunks)
                    
                    # Update statistics
                    for lang, count in file_stats['languages'].items():
                        language_stats[lang] = language_stats.get(lang, 0) + count
                    
                    for chunk_type, count in file_stats['chunk_types'].items():
                        chunk_type_stats[chunk_type] = chunk_type_stats.get(chunk_type, 0) + count
                    
                    total_lines += file_stats['lines']
                    complexity_scores.extend(file_stats['complexity_scores'])
                    
                    processed += 1
                    if progress_callback and processed % 20 == 0:
                        await progress_callback(processed, len(all_files), f"Processed {processed}/{len(all_files)} files")
                        
                except Exception as e:
                    logger.warning(f"Error processing file: {e}")
                    continue
        
        self.chunks = all_chunks
        logger.info(f"Extracted {len(all_chunks)} chunks")
        
        # Generate embeddings with progress
        if progress_callback:
            await progress_callback(len(all_files), len(all_files), "Generating embeddings...")
        
        chunk_texts = []
        for chunk in all_chunks:
            # Enhanced context for embeddings
            context = f"File: {chunk.file_path}\nType: {chunk.chunk_type}\nLanguage: {chunk.language}\n\n{chunk.content}"
            chunk_texts.append(context)
        
        self.embeddings = self.model.encode(chunk_texts, show_progress_bar=True, batch_size=32)
        
        # Build optimized FAISS index
        dimension = self.embeddings.shape[1]
        
        if len(all_chunks) > 10000:
            # Use more efficient index for large repositories
            self.index = faiss.IndexIVFFlat(faiss.IndexFlatIP(dimension), dimension, min(100, len(all_chunks) // 100))
            self.index.train(self.embeddings.astype(np.float32))
        else:
            self.index = faiss.IndexFlatIP(dimension)
        
        # Normalize embeddings for cosine similarity
        faiss.normalize_L2(self.embeddings.astype(np.float32))
        self.index.add(self.embeddings.astype(np.float32))
        
        # Create statistics
        self.stats = IndexStats(
            total_files=len(all_files),
            total_chunks=len(all_chunks),
            languages=language_stats,
            chunk_types=chunk_type_stats,
            avg_complexity=np.mean(complexity_scores) if complexity_scores else 0.0,
            total_lines=total_lines,
            last_updated=datetime.now().isoformat()
        )
        
        # Save to database
        self._save_to_database(repo_id, repo_path, repo_name)
        
        # Save index files
        self.save_index(repo_path / ".contributo_index")
        
        logger.info("Indexing completed successfully")
        return {
            "repo_id": repo_id,
            "stats": asdict(self.stats),
            "message": "Repository indexed successfully"
        }

    def _process_file(self, file_path: Path, repo_path: Path) -> tuple:
        """Process a single file and return chunks + stats"""
        try:
            with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
                content = f.read()
            
            rel_path = str(file_path.relative_to(repo_path))
            chunks = self.smart_chunk_content(rel_path, content)
            
            # Calculate file statistics
            languages = {}
            chunk_types = {}
            complexity_scores = []
            
            for chunk in chunks:
                languages[chunk.language] = languages.get(chunk.language, 0) + 1
                chunk_types[chunk.chunk_type] = chunk_types.get(chunk.chunk_type, 0) + 1
                complexity_scores.append(chunk.complexity_score)
            
            file_stats = {
                'languages': languages,
                'chunk_types': chunk_types,
                'lines': len(content.split('\n')),
                'complexity_scores': complexity_scores
            }
            
            return chunks, file_stats
            
        except Exception as e:
            logger.warning(f"Error processing {file_path}: {e}")
            return [], {'languages': {}, 'chunk_types': {}, 'lines': 0, 'complexity_scores': []}

    def _save_to_database(self, repo_id: str, repo_path: Path, repo_name: str):
        """Save repository info to database"""
        conn = sqlite3.connect(self.db.db_path)
        cursor = conn.cursor()
        
        cursor.execute("""
            INSERT OR REPLACE INTO repositories 
            (id, path, name, last_indexed, total_files, total_chunks, status)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (
            repo_id, str(repo_path), repo_name, datetime.now(),
            self.stats.total_files, self.stats.total_chunks, 'active'
        ))
        
        conn.commit()
        conn.close()

    def save_index(self, index_path: Path):
        """Save index with enhanced metadata"""
        index_path.mkdir(exist_ok=True)
        
        # Save FAISS index
        faiss.write_index(self.index, str(index_path / "faiss.index"))
        
        # Save chunks with all metadata
        with open(index_path / "chunks.pkl", 'wb') as f:
            pickle.dump(self.chunks, f)
        
        # Save embeddings
        np.save(index_path / "embeddings.npy", self.embeddings)
        
        # Save statistics
        with open(index_path / "stats.json", 'w') as f:
            json.dump(asdict(self.stats), f, indent=2)
        
        logger.info(f"Enhanced index saved to {index_path}")

    def load_index(self, index_path: Path) -> bool:
        """Load existing index with validation"""
        try:
            if not all((index_path / f).exists() for f in ["faiss.index", "chunks.pkl", "embeddings.npy"]):
                return False
            
            self.index = faiss.read_index(str(index_path / "faiss.index"))
            
            with open(index_path / "chunks.pkl", 'rb') as f:
                self.chunks = pickle.load(f)
            
            self.embeddings = np.load(index_path / "embeddings.npy")
            
            # Load statistics if available
            stats_file = index_path / "stats.json"
            if stats_file.exists():
                with open(stats_file, 'r') as f:
                    stats_data = json.load(f)
                    self.stats = IndexStats(**stats_data)
            
            logger.info(f"Enhanced index loaded from {index_path}")
            return True
            
        except Exception as e:
            logger.error(f"Error loading index: {e}")
            return False

    def advanced_search(self, query: str, filters: Dict[str, Any] = None, top_k: int = 15) -> List[Dict[str, Any]]:
        """Enhanced search with filtering and ranking"""
        if not self.index:
            return []
        
        filters = filters or {}
        
        # Generate query embedding
        query_embedding = self.model.encode([query])
        faiss.normalize_L2(query_embedding.astype(np.float32))
        
        # Search with more results for filtering
        search_k = min(top_k * 3, len(self.chunks))
        scores, indices = self.index.search(query_embedding.astype(np.float32), search_k)
        
        results = []
        for score, idx in zip(scores[0], indices[0]):
            if idx < len(self.chunks):
                chunk = self.chunks[idx]
                
                # Apply filters
                if self._matches_filters(chunk, filters):
                    result = {
                        **asdict(chunk),
                        'relevance_score': float(score),
                        'snippet': self._create_snippet(chunk.content, query)
                    }
                    results.append(result)
        
        # Re-rank results by relevance and quality
        results = self._rerank_results(results, query)
        
        return results[:top_k]

    def _matches_filters(self, chunk: CodeChunk, filters: Dict[str, Any]) -> bool:
        """Check if chunk matches the provided filters"""
        if 'language' in filters and chunk.language not in filters['language']:
            return False
        
        if 'chunk_type' in filters and chunk.chunk_type not in filters['chunk_type']:
            return False
        
        if 'min_complexity' in filters and chunk.complexity_score < filters['min_complexity']:
            return False
        
        if 'max_complexity' in filters and chunk.complexity_score > filters['max_complexity']:
            return False
        
        if 'file_pattern' in filters:
            import fnmatch
            if not fnmatch.fnmatch(chunk.file_path.lower(), filters['file_pattern'].lower()):
                return False
        
        return True

    def _create_snippet(self, content: str, query: str, max_length: int = 200) -> str:
        """Create a relevant snippet highlighting query terms"""
        words = query.lower().split()
        content_lower = content.lower()
        
        # Find the best starting position
        best_pos = 0
        best_score = 0
        
        for i in range(0, len(content) - max_length, 20):
            snippet = content_lower[i:i + max_length]
            score = sum(snippet.count(word) for word in words)
            if score > best_score:
                best_score = score
                best_pos = i
        
        snippet = content[best_pos:best_pos + max_length]
        if best_pos > 0:
            snippet = "..." + snippet
        if best_pos + max_length < len(content):
            snippet = snippet + "..."
        
        return snippet

    def _rerank_results(self, results: List[Dict], query: str) -> List[Dict]:
        """Re-rank results using multiple signals"""
        query_lower = query.lower()
        
        for result in results:
            # Base relevance score from embedding similarity
            score = result['relevance_score']
            
            # Boost exact matches in exports/function names
            if any(query_lower in export.lower() for export in result['exports']):
                score += 0.3
            
            # Boost by chunk type relevance
            type_boost = {
                'function': 0.2,
                'class': 0.15,
                'component': 0.15,
                'interface': 0.1,
                'other': 0.0
            }
            score += type_boost.get(result['chunk_type'], 0.0)
            
            # Penalize overly complex chunks unless specifically looking for complexity
            if result['complexity_score'] > 7 and 'complex' not in query_lower:
                score -= 0.1
            
            result['final_score'] = score
        
        return sorted(results, key=lambda x: x['final_score'], reverse=True)

# Global indexer instance
indexer = SmartCodeIndexer()

# Enhanced Ollama client with model management
class OllamaClient:
    def __init__(self, base_url: str = "http://localhost:11434"):
        self.base_url = base_url
        self.available_models = []
        self.preferred_models = ["codestral", "deepseek-coder", "llama2", "mistral"]
    
    def is_available(self) -> bool:
        try:
            response = requests.get(f"{self.base_url}/api/tags", timeout=5)
            if response.status_code == 200:
                self.available_models = [model['name'] for model in response.json().get('models', [])]
                return True
        except:
            pass
        return False
    
    def get_best_model(self) -> Optional[str]:
        """Get the best available model for code assistance"""
        for preferred in self.preferred_models:
            for available in self.available_models:
                if preferred in available.lower():
                    return available
        return self.available_models[0] if self.available_models else None
    
    async def generate_response(self, model: str, prompt: str, context: List[Dict] = None) -> str:
        """Generate enhanced response with context"""
        try:
            # Enhance prompt with context
            if context:
                context_str = "\n\n--- RELEVANT CODE CONTEXT ---\n"
                for i, ctx in enumerate(context[:3], 1):
                    context_str += f"\n{i}. **{ctx['file_path']}** (lines {ctx['start_line']}-{ctx['end_line']})\n"
                    context_str += f"```{ctx['language']}\n{ctx['content'][:800]}\n```\n"
                
                prompt = context_str + "\n--- USER QUERY ---\n" + prompt
            
            response = requests.post(
                f"{self.base_url}/api/generate",
                json={
                    "model": model,
                    "prompt": prompt,
                    "stream": False,
                    "options": {
                        "temperature": 0.7,
                        "top_p": 0.9,
                        "max_tokens": 2000
                    }
                },
                timeout=60
            )
            
            if response.status_code == 200:
                return response.json().get('response', 'No response generated')
            else:
                return f"Error: {response.status_code} - {response.text}"
                
        except Exception as e:
            return f"Error communicating with Ollama: {str(e)}"

ollama_client = OllamaClient()

# API Routes
@app.get("/api/health")
async def health_check():
    """Enhanced health check with system info"""
    ollama_status = ollama_client.is_available()
    return {
        "status": "healthy",
        "timestamp": datetime.now().isoformat(),
        "ollama_available": ollama_status,
        "models": ollama_client.available_models,
        "best_model": ollama_client.get_best_model(),
        "indexed_chunks": len(indexer.chunks) if indexer.chunks else 0,
        "stats": asdict(indexer.stats) if indexer.stats else None
    }

@app.post("/api/repositories/index")
async def index_repository(request: dict, background_tasks: BackgroundTasks):
    """Enhanced repository indexing endpoint"""
    repo_path = request.get("repo_path")
    repo_name = request.get("repo_name")
    force_reindex = request.get("force_reindex", False)
    
    if not repo_path:
        raise HTTPException(status_code=400, detail="repo_path is required")
    
    try:
        repo_path_obj = Path(repo_path)
        index_path = repo_path_obj / ".contributo_index"
        
        # Check if index exists and is recent
        if not force_reindex and index_path.exists():
            if indexer.load_index(index_path):
                return {
                    "message": "Loaded existing index",
                    "stats": asdict(indexer.stats),
                    "cached": True
                }
        
        # Create new index
        result = await indexer.index_repository(repo_path, repo_name)
        
        return result
        
    except Exception as e:
        logger.error(f"Indexing error: {e}")
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/api/search")
async def search_code(request: dict):
    """Enhanced search endpoint with filtering"""
    query = request.get("query")
    filters = request.get("filters", {})
    top_k = request.get("top_k", 10)
    
    if not query:
        raise HTTPException(status_code=400, detail="query is required")
    
    if not indexer.chunks:
        raise HTTPException(status_code=400, detail="No repository indexed")
    
    start_time = time.time()
    results = indexer.advanced_search(query, filters, top_k)
    execution_time = time.time() - start_time
    
    # Log search for analytics
    search_id = str(uuid.uuid4())
    # You could save this to database here
    
    return {
        "query": query,
        "results": results,
        "total_results": len(results),
        "execution_time": execution_time,
        "filters_applied": filters
    }

@app.get("/api/repositories/{repo_id}/stats")
async def get_repository_stats(repo_id: str):
    """Get detailed repository statistics"""
    if not indexer.stats:
        raise HTTPException(status_code=404, detail="No statistics available")
    
    return {
        "repo_id": repo_id,
        "stats": asdict(indexer.stats),
        "chunks_sample": [
            {
                "file_path": chunk.file_path,
                "chunk_type": chunk.chunk_type,
                "language": chunk.language,
                "complexity_score": chunk.complexity_score,
                "exports": chunk.exports[:3]  # First 3 exports
            }
            for chunk in indexer.chunks[:10]  # First 10 chunks as sample
        ]
    }

@app.post("/api/feedback")
async def submit_feedback(request: dict):
    """Submit user feedback for continuous improvement"""
    feedback_data = {
        "id": str(uuid.uuid4()),
        "query": request.get("query"),
        "response": request.get("response"),
        "rating": request.get("rating"),
        "feedback": request.get("feedback"),
        "timestamp": datetime.now().isoformat()
    }
    
    # Save to database (implementation depends on your needs)
    logger.info(f"Feedback received: {feedback_data}")
    
    return {"message": "Feedback submitted successfully", "id": feedback_data["id"]}

@app.websocket("/ws/chat/{repo_id}")
async def chat_endpoint(websocket: WebSocket, repo_id: str):
    """Enhanced WebSocket chat endpoint"""
    await websocket.accept()
    
    try:
        while True:
            # Receive message
            data = await websocket.receive_json()
            query = data.get("query", "")
            model = data.get("model") or ollama_client.get_best_model()
            filters = data.get("filters", {})
            
            if not query:
                await websocket.send_json({
                    "type": "error", 
                    "message": "No query provided"
                })
                continue
            
            if not indexer.chunks:
                await websocket.send_json({
                    "type": "error", 
                    "message": "No repository indexed"
                })
                continue
            
            # Search for relevant code
            await websocket.send_json({
                "type": "status", 
                "message": "🔍 Searching relevant code..."
            })
            
            search_results = indexer.advanced_search(query, filters, top_k=8)
            
            if not search_results:
                await websocket.send_json({
                    "type": "response",
                    "message": "🤔 I couldn't find any relevant code for your query. Try rephrasing or checking if the repository is properly indexed.",
                    "search_results": []
                })
                continue
            
            # Generate AI response
            await websocket.send_json({
                "type": "status", 
                "message": "🤖 Generating AI response..."
            })
            
            if ollama_client.is_available() and model:
                enhanced_prompt = f"""You are Contributo, an expert AI coding assistant specialized in helping developers understand and contribute to codebases.

Based on the provided code context, please provide a comprehensive and helpful response to the user's query.

Guidelines:
1. Be specific and reference the actual code shown
2. Provide actionable insights and suggestions
3. Include code examples when relevant
4. Explain complex concepts clearly
5. Suggest best practices and potential improvements
6. Help with onboarding and contribution strategies

User Query: {query}

Please provide a detailed, helpful response:"""

                response = await ollama_client.generate_response(
                    model, enhanced_prompt, search_results
                )
            else:
                # Fallback response when Ollama is not available
                response = f"""## 📋 Code Analysis Results

**Query:** {query}

I found **{len(search_results)}** relevant code sections in your repository:

### 🎯 Most Relevant Matches:
"""
                for i, result in enumerate(search_results[:3], 1):
                    response += f"""
**{i}. {result['file_path']}** (lines {result['start_line']}-{result['end_line']})
- **Type:** {result['chunk_type']} in {result['language']}
- **Complexity:** {result['complexity_score']:.1f}/10
- **Exports:** {', '.join(result['exports'][:3]) if result['exports'] else 'None'}

```{result['language']}
{result['snippet']}
```
"""

                response += f"""
### 💡 Quick Insights:
- **Languages found:** {', '.join(set(r['language'] for r in search_results))}
- **Code types:** {', '.join(set(r['chunk_type'] for r in search_results))}
- **Average complexity:** {np.mean([r['complexity_score'] for r in search_results]):.1f}/10

**Note:** Install and run Ollama with a code model (like `ollama pull codestral`) for detailed AI-powered analysis and suggestions!

Visit: https://ollama.ai for installation instructions.
"""
            
            await websocket.send_json({
                "type": "response",
                "message": response,
                "search_results": search_results[:5],  # Send top 5 for UI
                "metadata": {
                    "total_results": len(search_results),
                    "languages": list(set(r['language'] for r in search_results)),
                    "avg_complexity": np.mean([r['complexity_score'] for r in search_results]),
                    "model_used": model or "fallback"
                }
            })
            
    except WebSocketDisconnect:
        logger.info(f"Client disconnected from repo {repo_id}")
    except Exception as e:
        logger.error(f"WebSocket error for repo {repo_id}: {e}")
        try:
            await websocket.send_json({
                "type": "error", 
                "message": f"An error occurred: {str(e)}"
            })
        except:
            pass

@app.get("/api/repositories")
async def list_repositories():
    """List all indexed repositories"""
    conn = sqlite3.connect(indexer.db.db_path)
    cursor = conn.cursor()
    
    cursor.execute("""
        SELECT id, path, name, last_indexed, total_files, total_chunks, status
        FROM repositories 
        WHERE status = 'active'
        ORDER BY last_indexed DESC
    """)
    
    repos = []
    for row in cursor.fetchall():
        repos.append({
            "id": row[0],
            "path": row[1],
            "name": row[2],
            "last_indexed": row[3],
            "total_files": row[4],
            "total_chunks": row[5],
            "status": row[6]
        })
    
    conn.close()
    return {"repositories": repos}

if __name__ == "__main__":
    import uvicorn
    print("🚀 Starting Contributo Backend...")
    print("📊 Dashboard: http://localhost:8000/docs")
    uvicorn.run(
        app, 
        host="0.0.0.0", 
        port=8000,
        log_level="info",
        reload=True
    )